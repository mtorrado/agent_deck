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

use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    path::PathBuf,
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
const MAX_PAYLOAD: u64 = 1 << 20;

/// Datos del receptor de hooks, compartidos con el lanzador de sesiones.
pub struct HookServer {
    pub port: u16,
    pub token: String,
    /// Archivo de settings con los hooks, para `claude --settings`.
    pub settings_path: Option<PathBuf>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct HookEvent {
    id: String,
    event: String,
    notification_type: Option<String>,
    message: Option<String>,
    /// Herramienta para la que se pide permiso (evento PermissionRequest).
    tool_name: Option<String>,
}

/// Modo cliente (`agent-deck.exe --hook`): reenvía el evento a la app y sale.
/// Nunca falla ni imprime nada: un hook roto no debe molestar a Claude Code.
pub fn run_client() {
    let mut input = String::new();
    let _ = std::io::stdin().take(MAX_PAYLOAD).read_to_string(&mut input);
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
    let payload: Value = serde_json::from_str(&input).unwrap_or(Value::Null);
    let message = json!({ "token": token, "session": session, "payload": payload });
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
        return HookServer { port: 0, token, settings_path: None };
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
            if let Some(event) = parse_event(&text, &expected) {
                let _ = handle.emit("agent-hook", event);
            }
        }
    });

    HookServer { port, token, settings_path: write_settings(app) }
}

fn parse_event(text: &str, expected_token: &str) -> Option<HookEvent> {
    let msg: Value = serde_json::from_str(text).ok()?;
    if msg.get("token")?.as_str()? != expected_token {
        return None;
    }
    let payload = msg.get("payload")?;
    let field = |name: &str| payload.get(name).and_then(Value::as_str).map(str::to_string);
    Some(HookEvent {
        id: msg.get("session")?.as_str()?.to_string(),
        event: field("hook_event_name")?,
        notification_type: field("notification_type"),
        message: field("message"),
        tool_name: field("tool_name"),
    })
}

/// Escribe el JSON de settings que registra este ejecutable como hook.
fn write_settings(app: &AppHandle) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    // Los builds de desarrollo usan su propio archivo para no pisar el de la app instalada.
    let name = if cfg!(debug_assertions) { "claude-hooks-dev.json" } else { "claude-hooks.json" };
    let path = app.path().app_local_data_dir().ok()?.join(name);
    std::fs::create_dir_all(path.parent()?).ok()?;
    std::fs::write(&path, settings_json(&exe.to_string_lossy())).ok()?;
    Some(path)
}

fn settings_json(exe: &str) -> String {
    // Forma "exec" (con `args`): Claude Code lanza el ejecutable directo, sin shell,
    // así no depende de Git Bash ni de cómo se escapen las comillas de la ruta.
    let entry = json!([{
        "hooks": [{ "type": "command", "command": exe, "args": [HOOK_FLAG], "timeout": 5 }]
    }]);
    let hooks: serde_json::Map<String, Value> =
        EVENTS.iter().map(|e| (e.to_string(), entry.clone())).collect();
    json!({ "hooks": hooks }).to_string()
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
        let v: Value = serde_json::from_str(&settings_json(r"C:\Program Files\AgentDeck\agent-deck.exe")).unwrap();
        for event in EVENTS {
            let hook = &v["hooks"][event][0]["hooks"][0];
            assert_eq!(hook["type"], "command");
            assert_eq!(hook["command"], r"C:\Program Files\AgentDeck\agent-deck.exe");
            assert_eq!(hook["args"][0], "--hook");
        }
    }

    #[test]
    fn parses_event_and_rejects_bad_token() {
        let text = json!({
            "token": "abc",
            "session": "s1",
            "payload": { "hook_event_name": "Notification", "notification_type": "permission_prompt", "message": "Claude needs your permission to use Bash" }
        })
        .to_string();
        let event = parse_event(&text, "abc").unwrap();
        assert_eq!(event.id, "s1");
        assert_eq!(event.event, "Notification");
        assert_eq!(event.notification_type.as_deref(), Some("permission_prompt"));
        assert!(parse_event(&text, "otro").is_none());
        assert!(parse_event("no es json", "abc").is_none());
    }
}
