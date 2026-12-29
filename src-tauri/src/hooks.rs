//! Hooks de Claude Code: señal exacta de cuándo el agente terminó o necesita algo.
//!
//! Cómo viaja un evento:
//!  1. Al lanzar `claude`, AgentDeck le pasa `--settings <archivo>` con hooks que
//!     ejecutan este mismo ejecutable con `--hook`.
//!  2. Claude Code corre ese comando en cada evento y le entrega un JSON por stdin.
//!  3. El proceso `--hook` (modo cliente, sin ventana) reenvía el JSON a la app por
//!     un socket local y termina enseguida, para no demorar a Claude.
//!  4. La app lo recibe, valida el token y emite `agent-hook` al frontend.
//!
//! La sesión, el puerto y el token llegan al cliente por variables de entorno que
//! AgentDeck define en el PTY y que Claude Code hereda a sus hooks.
//!
//! El mismo archivo de settings registra el `statusLine` (ver `statusline`), que
//! viaja por el mismo camino y se emite como `agent-status`.

use crate::statusline;

use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    fs::File,
    io::{Read, Seek, SeekFrom, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};

pub const HOOK_FLAG: &str = "--hook";
pub const ENV_PORT: &str = "AGENTDECK_HOOK_PORT";
pub const ENV_TOKEN: &str = "AGENTDECK_HOOK_TOKEN";
pub const ENV_SESSION: &str = "AGENTDECK_SESSION";

/// Eventos de Claude Code que nos interesan.
const EVENTS: &[&str] = &[
    "SessionStart",
    "UserPromptSubmit",
    "PermissionRequest",
    "Notification",
    "Stop",
    "StopFailure",
];
/// Cambio de modelo (con /model o desde el combo): trae `to_model`. Solo se registra
/// en versiones de Claude Code que lo conocen (ver `claude::supports_model_switch_hook`).
const MODEL_SWITCH_EVENT: &str = "PostModelSwitch";
const MAX_PAYLOAD: u64 = 1 << 20;
/// Cuánto del final del transcript se lee para encontrar la última respuesta.
const TRANSCRIPT_TAIL: u64 = 512 * 1024;

/// Datos del receptor de hooks, compartidos con el lanzador de sesiones.
pub struct HookServer {
    pub port: u16,
    pub token: String,
    /// Archivo de settings con los hooks, para `claude --settings`.
    pub settings_path: Option<PathBuf>,
    /// El mismo, más el hook de cambio de modelo, para versiones que lo conocen.
    pub settings_path_model_switch: Option<PathBuf>,
}

impl HookServer {
    /// Settings para la versión de Claude Code que se va a lanzar (None: no se sabe).
    pub fn settings_for(&self, version: Option<&str>) -> Option<&PathBuf> {
        let modern = version.is_some_and(crate::claude::supports_model_switch_hook);
        if modern { self.settings_path_model_switch.as_ref() } else { None }.or(self.settings_path.as_ref())
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HookEvent {
    id: String,
    event: String,
    notification_type: Option<String>,
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    prompt: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply: Option<String>,
    /// Herramienta para la que se pide permiso (evento PermissionRequest).
    tool_name: Option<String>,
    /// Modelo en uso (p. ej. `claude-opus-5-5`): lo trae `SessionStart`, y en `Stop`
    /// sale de la última respuesta del transcript.
    model: Option<String>,
}

/// Modo cliente (`agent-deck.exe --hook`): reenvía el evento a la app y sale.
/// Nunca falla ni imprime nada: un hook roto no debe molestar a Claude Code.
pub fn run_client() {
    let mut input = String::new();
    let _ = std::io::stdin().take(MAX_PAYLOAD).read_to_string(&mut input);
    let payload: Value = serde_json::from_str(&input).unwrap_or(Value::Null);
    send("payload", &payload);
}

/// Manda un mensaje a la app desde un proceso cliente, bajo la clave `kind`.
pub fn send(kind: &str, data: &Value) {
    let (Ok(port), Ok(token), Ok(session)) = (
        std::env::var(ENV_PORT),
        std::env::var(ENV_TOKEN),
        std::env::var(ENV_SESSION),
    ) else {
        return; // Claude corriendo fuera de AgentDeck: no hay a quién avisar.
    };
    let Ok(port) = port.parse::<u16>() else {
        return;
    };
    let mut message = json!({ "token": token, "session": session });
    message[kind] = data.clone();
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
        let _ = stream.write_all(message.to_string().as_bytes());
    }
}

/// Arranca el receptor local y escribe el archivo de settings con los hooks.
pub fn start(app: &AppHandle) -> HookServer {
    let token = random_token();
    let Ok(listener) = TcpListener::bind(("127.0.0.1", 0)) else {
        return HookServer { port: 0, token, settings_path: None, settings_path_model_switch: None };
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);

    let handle = app.clone();
    let expected = token.clone();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let mut text = String::new();
            if stream.take(MAX_PAYLOAD).read_to_string(&mut text).is_err() {
                continue;
            }
            let Some(msg) = authorized(&text, &expected) else { continue };
            if let Some(event) = parse_event(&msg) {
                let _ = handle.emit("agent-hook", event);
            } else if let Some(event) = statusline::parse_event(&msg) {
                let _ = handle.emit("agent-status", event);
            }
        }
    });

    HookServer {
        port,
        token,
        settings_path: write_settings(app, "claude-hooks", false),
        settings_path_model_switch: write_settings(app, "claude-hooks-model", true),
    }
}

/// El mensaje, solo si trae el token de esta instancia de la app.
fn authorized(text: &str, expected_token: &str) -> Option<Value> {
    let msg: Value = serde_json::from_str(text).ok()?;
    (msg.get("token")?.as_str()? == expected_token).then_some(msg)
}

fn parse_event(msg: &Value) -> Option<HookEvent> {
    let payload = msg.get("payload")?;
    let field = |name: &str| payload.get(name).and_then(Value::as_str).map(str::to_string);
    let event = field("hook_event_name")?;
    Some(HookEvent {
        id: msg.get("session")?.as_str()?.to_string(),
        prompt: if event == "UserPromptSubmit" { field("prompt") } else { None },
        reply: if event == "Stop" {
            payload.get("last_assistant_message").and_then(Value::as_str)
                .map(|s| s.chars().take(500).collect())
        } else {
            None
        },
        event,
        notification_type: field("notification_type"),
        message: field("message"),
        tool_name: field("tool_name"),
        model: model_of(payload),
    })
}

/// Modelo del evento: `to_model` (PostModelSwitch), el campo `model` (texto u objeto
/// con `id`) o, si no viene, el de la última respuesta registrada en el transcript.
fn model_of(payload: &Value) -> Option<String> {
    let direct = match payload.get("to_model").or_else(|| payload.get("model")) {
        Some(Value::String(s)) => Some(s.clone()),
        Some(obj @ Value::Object(_)) => obj.get("id").and_then(Value::as_str).map(str::to_string),
        _ => None,
    };
    direct.filter(|m| !m.is_empty()).or_else(|| {
        let path = payload.get("transcript_path")?.as_str()?;
        last_model(Path::new(path))
    })
}

/// Modelo de la última respuesta del agente principal en un transcript (JSONL).
fn last_model(path: &Path) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(TRANSCRIPT_TAIL))).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    text.lines().rev().filter(|l| l.contains("\"assistant\"")).find_map(|line| {
        let entry: Value = serde_json::from_str(line).ok()?;
        if entry.get("type")?.as_str()? != "assistant" || entry.get("isSidechain") == Some(&Value::Bool(true)) {
            return None;
        }
        let model = entry.get("message")?.get("model")?.as_str()?;
        // "<synthetic>": mensajes que arma el propio CLI (errores, cortes), no un modelo.
        (!model.is_empty() && !model.starts_with('<')).then(|| model.to_string())
    })
}

/// Escribe el JSON de settings que registra este ejecutable como hook.
fn write_settings(app: &AppHandle, base: &str, model_switch: bool) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    // Los builds de desarrollo usan su propio archivo para no pisar el de la app instalada.
    let name = if cfg!(debug_assertions) { format!("{base}-dev.json") } else { format!("{base}.json") };
    let path = app.path().app_local_data_dir().ok()?.join(name);
    std::fs::create_dir_all(path.parent()?).ok()?;
    let exe = exe.to_string_lossy();
    std::fs::write(&path, settings_json(&exe, model_switch, statusline::settings_entry(&exe))).ok()?;
    Some(path)
}

fn settings_json(exe: &str, model_switch: bool, status_line: Value) -> String {
    // Forma "exec" (con `args`): Claude Code lanza el ejecutable directo, sin shell,
    // así no depende de Git Bash ni de cómo se escapen las comillas de la ruta.
    let entry = json!([{
        "hooks": [{ "type": "command", "command": exe, "args": [HOOK_FLAG], "timeout": 5 }]
    }]);
    let hooks: serde_json::Map<String, Value> =
        EVENTS
            .iter()
            .chain(model_switch.then_some(&MODEL_SWITCH_EVENT))
            .map(|e| (e.to_string(), entry.clone()))
            .collect();
    json!({ "hooks": hooks, "statusLine": status_line }).to_string()
}

fn random_token() -> String {
    // RandomState se siembra con aleatoriedad del sistema en cada instancia.
    let part = || RandomState::new().build_hasher().finish();
    format!("{:016x}{:016x}", part(), part())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_register_every_event_with_this_exe() {
        let exe = r"C:\Program Files\AgentDeck\agent-deck.exe";
        for model_switch in [false, true] {
            let status = json!({ "type": "command", "command": "linea" });
            let v: Value = serde_json::from_str(&settings_json(exe, model_switch, status)).unwrap();
            assert_eq!(v["statusLine"]["command"], "linea");
            for event in EVENTS {
                let hook = &v["hooks"][event][0]["hooks"][0];
                assert_eq!(hook["type"], "command");
                assert_eq!(hook["command"], exe);
                assert_eq!(hook["args"][0], "--hook");
            }
            // El evento nuevo solo va en el archivo para versiones que lo conocen.
            assert_eq!(v["hooks"].get(MODEL_SWITCH_EVENT).is_some(), model_switch);
        }
    }

    #[test]
    fn picks_settings_by_claude_version() {
        let server = HookServer {
            port: 1,
            token: String::new(),
            settings_path: Some(PathBuf::from("viejo.json")),
            settings_path_model_switch: Some(PathBuf::from("nuevo.json")),
        };
        let pick = |v| server.settings_for(v).unwrap().to_string_lossy().into_owned();
        assert_eq!(pick(Some("2.1.334")), "nuevo.json");
        assert_eq!(pick(Some("2.1.200")), "viejo.json");
        assert_eq!(pick(None), "viejo.json");
    }

    #[test]
    fn parses_event_and_rejects_bad_token() {
        let text = json!({
            "token": "abc",
            "session": "s1",
            "payload": { "hook_event_name": "Notification", "notification_type": "permission_prompt", "message": "Claude needs your permission to use Bash" }
        })
        .to_string();
        let event = parse_event(&authorized(&text, "abc").unwrap()).unwrap();
        assert_eq!(event.id, "s1");
        assert_eq!(event.event, "Notification");
        assert_eq!(event.notification_type.as_deref(), Some("permission_prompt"));
        assert!(authorized(&text, "otro").is_none());
        assert!(authorized("no es json", "abc").is_none());
    }

    #[test]
    fn history_fields_are_scoped_to_their_events() {
        let event = |kind: &str| parse_event(&json!({
            "session": "session-a",
            "payload": {
                "hook_event_name": kind,
                "prompt": "Pregunta",
                "last_assistant_message": "ú".repeat(600)
            }
        })).unwrap();
        let submit = event("UserPromptSubmit");
        assert_eq!(submit.prompt.as_deref(), Some("Pregunta"));
        assert!(submit.reply.is_none());
        let stop = event("Stop");
        assert_eq!(stop.reply.unwrap().chars().count(), 500);
        assert!(stop.prompt.is_none());
        let notification = event("Notification");
        assert!(notification.prompt.is_none() && notification.reply.is_none());
    }

    #[test]
    fn model_from_session_start_or_transcript() {
        let start = json!({ "hook_event_name": "SessionStart", "model": "claude-opus-5-5" });
        assert_eq!(model_of(&start).as_deref(), Some("claude-opus-5-5"));
        let switch = json!({ "hook_event_name": "PostModelSwitch", "from_model": "claude-opus-5-5", "to_model": "claude-fable-5-2" });
        assert_eq!(model_of(&switch).as_deref(), Some("claude-fable-5-2"));

        let path = std::env::temp_dir().join(format!("agentdeck-transcript-{}.jsonl", random_token()));
        let lines = [
            json!({ "type": "assistant", "message": { "model": "claude-opus-5-5" } }),
            json!({ "type": "assistant", "message": { "model": "claude-sonnet-5-5" } }),
            json!({ "type": "assistant", "isSidechain": true, "message": { "model": "claude-haiku-5-5" } }),
            json!({ "type": "assistant", "message": { "model": "<synthetic>" } }),
            json!({ "type": "user", "message": { "content": "hola" } }),
        ];
        let body: Vec<String> = lines.iter().map(Value::to_string).collect();
        std::fs::write(&path, body.join("
")).unwrap();
        let stop = json!({ "hook_event_name": "Stop", "transcript_path": path.to_string_lossy() });
        let found = model_of(&stop);
        let _ = std::fs::remove_file(&path);
        assert_eq!(found.as_deref(), Some("claude-sonnet-5-5"));
        assert_eq!(model_of(&json!({ "hook_event_name": "Stop" })), None);
    }
}
