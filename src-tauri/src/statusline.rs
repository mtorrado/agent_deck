//! `statusLine` de Claude Code: de ahí salen el contexto usado por cada sesión y los
//! límites de la cuenta (ventanas de 5 horas y de 7 días).
//!
//! Claude Code ejecuta este mismo ejecutable con `--statusline` y le entrega un JSON
//! por stdin. El proceso lo reenvía a la app (como los hooks) y, como nuestro
//! `statusLine` tapa al que tenga configurado el usuario, corre el original con el
//! mismo JSON y devuelve su salida.

use crate::agents;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

pub const FLAG: &str = "--statusline";
/// Marca puesta al correr el `statusLine` del usuario, para no encadenarse en bucle
/// si ese comando termina llamando otra vez a AgentDeck.
const ENV_CHAINED: &str = "AGENTDECK_STATUSLINE_CHAINED";
const MAX_PAYLOAD: u64 = 1 << 20;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    /// Porcentaje usado (0 a 100).
    used: f64,
    /// Momento en que se reinicia, en segundos Unix.
    resets_at: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatusEvent {
    id: String,
    /// Porcentaje de contexto usado por la sesión; None antes de la primera respuesta.
    context: Option<f64>,
    five_hour: Option<Window>,
    seven_day: Option<Window>,
}

/// Modo cliente (`agent-deck.exe --statusline`): avisa a la app y muestra la línea
/// de estado del usuario, si tiene una.
pub fn run_client() {
    let mut input = String::new();
    let _ = std::io::stdin().take(MAX_PAYLOAD).read_to_string(&mut input);
    let payload: Value = serde_json::from_str(&input).unwrap_or(Value::Null);
    crate::hooks::send("status", &payload);

    if std::env::var_os(ENV_CHAINED).is_some() {
        return;
    }
    let project = payload
        .pointer("/workspace/project_dir")
        .or_else(|| payload.get("cwd"))
        .and_then(Value::as_str)
        .map(PathBuf::from);
    let Some(original) = user_status_line(project.as_deref(), config_dir().as_deref()) else {
        return;
    };
    if let Some(command) = original.get("command").and_then(Value::as_str) {
        std::process::exit(run_original(command, &input, project.as_deref()));
    }
}

/// Mensaje del cliente `--statusline` ya validado el token.
pub fn parse_event(msg: &Value) -> Option<StatusEvent> {
    let payload = msg.get("status")?;
    let window = |name: &str| {
        let w = payload.get("rate_limits")?.get(name)?;
        Some(Window {
            used: w.get("used_percentage")?.as_f64()?,
            resets_at: w.get("resets_at")?.as_f64()? as u64,
        })
    };
    Some(StatusEvent {
        id: msg.get("session")?.as_str()?.to_string(),
        context: payload.pointer("/context_window/used_percentage").and_then(Value::as_f64),
        five_hour: window("five_hour"),
        seven_day: window("seven_day"),
    })
}

/// Entrada `statusLine` para el `--settings` de AgentDeck. Conserva las opciones de
/// presentación (margen, refresco…) de la que el usuario tenga en su configuración.
pub fn settings_entry(exe: &str) -> Value {
    let mut entry = user_status_line(None, config_dir().as_deref()).unwrap_or_else(|| json!({}));
    entry["type"] = json!("command");
    entry["command"] = json!(command_for(exe, cfg!(windows) && git_bash().is_none()));
    entry
}

/// `statusLine` no admite la forma "exec" de los hooks: es una línea de shell. Claude
/// Code la corre con Git Bash o, en Windows sin Git, con PowerShell.
fn command_for(exe: &str, powershell: bool) -> String {
    if powershell {
        // `| Write-Output` hace que PowerShell espere al ejecutable y tome su salida.
        format!("& '{}' {FLAG} | Write-Output", exe.replace('\'', "''"))
    } else {
        let path = if cfg!(windows) { exe.replace('\\', "/") } else { exe.to_string() };
        format!("'{}' {FLAG}", path.replace('\'', r"'\''"))
    }
}

/// Carpeta de configuración del usuario de Claude Code.
fn config_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()) {
        return Some(dir.into());
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".claude"))
}

/// El `statusLine` que Claude Code usaría sin AgentDeck: el del proyecto (local y
/// compartido) le gana al del usuario.
fn user_status_line(project: Option<&Path>, config: Option<&Path>) -> Option<Value> {
    let project = project.map(|p| p.join(".claude"));
    let files = [
        project.as_ref().map(|p| p.join("settings.local.json")),
        project.as_ref().map(|p| p.join("settings.json")),
        config.map(|c| c.join("settings.json")),
    ];
    files.into_iter().flatten().find_map(|file| {
        let text = std::fs::read_to_string(file).ok()?;
        let settings: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
        let entry = settings.get("statusLine")?;
        let command = entry.get("command")?.as_str()?;
        (!command.trim().is_empty()).then(|| entry.clone())
    })
}

/// Git Bash, buscado como lo hace Claude Code. El `bash` del PATH no sirve: en
/// Windows suele ser el de WSL.
fn git_bash() -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    if let Some(path) = std::env::var_os("CLAUDE_CODE_GIT_BASH_PATH").map(PathBuf::from) {
        if path.is_file() {
            return Some(path);
        }
    }
    // git.exe vive en <Git>\cmd, <Git>\bin o <Git>\mingw64\bin.
    let near_git = agents::resolve("git")
        .into_iter()
        .flat_map(|git| git.ancestors().skip(2).take(2).map(Path::to_path_buf).collect::<Vec<_>>());
    let usual = [("ProgramFiles", "Git"), ("LOCALAPPDATA", r"Programs\Git")]
        .into_iter()
        .filter_map(|(var, sub)| Some(PathBuf::from(std::env::var_os(var)?).join(sub)));
    near_git.chain(usual).map(|root| root.join("bin").join("bash.exe")).find(|p| p.is_file())
}

/// Corre el `statusLine` original con el mismo JSON; su salida va directo a la nuestra.
fn run_original(command: &str, input: &str, project: Option<&Path>) -> i32 {
    let mut cmd = if cfg!(windows) {
        match git_bash() {
            Some(bash) => {
                let mut c = Command::new(bash);
                c.args(["-c", command]);
                c
            }
            None => {
                let mut c = Command::new("powershell");
                c.args(["-NoProfile", "-NonInteractive", "-Command", command]);
                c
            }
        }
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", command]);
        c
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Somos una app sin consola: sin esto cada refresco abriría una ventana.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Some(dir) = project.filter(|d| d.is_dir()) {
        cmd.current_dir(dir);
    }
    let child = cmd
        .env(ENV_CHAINED, "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return 1;
    };
    if let Some(mut stdin) = child.stdin.take() {
        // Un comando que no lee su entrada cierra el pipe antes: no es un error.
        let _ = stdin.write_all(input.as_bytes());
    }
    let Ok(out) = child.wait_with_output() else {
        return 1;
    };
    let mut stdout = std::io::stdout();
    let _ = stdout.write_all(&out.stdout);
    let _ = stdout.flush();
    out.status.code().unwrap_or(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_context_and_account_limits() {
        let msg = json!({ "session": "s1", "status": {
            "context_window": { "used_percentage": 62 },
            "rate_limits": {
                "five_hour": { "used_percentage": 23.5, "resets_at": 1738425600 },
                "seven_day": { "used_percentage": 41.2, "resets_at": 1738857600 }
            }
        }});
        let event = parse_event(&msg).unwrap();
        assert_eq!(event.id, "s1");
        assert_eq!(event.context, Some(62.0));
        assert_eq!(event.five_hour, Some(Window { used: 23.5, resets_at: 1738425600 }));
        assert_eq!(event.seven_day, Some(Window { used: 41.2, resets_at: 1738857600 }));
    }

    #[test]
    fn missing_data_is_none() {
        // Antes de la primera respuesta, o sin suscripción.
        let msg = json!({ "session": "s1", "status": { "context_window": { "used_percentage": null } } });
        let event = parse_event(&msg).unwrap();
        assert_eq!(event.context, None);
        assert_eq!(event.five_hour, None);
        assert_eq!(event.seven_day, None);
        assert!(parse_event(&json!({ "session": "s1", "payload": {} })).is_none());
    }

    #[test]
    fn quotes_the_command_for_each_shell() {
        let exe = if cfg!(windows) { r"C:\Archivos de programa\O'Hara\agent-deck.exe" } else { "/Apps/O'Hara/agent-deck" };
        let bash = command_for(exe, false);
        if cfg!(windows) {
            assert_eq!(bash, r"'C:/Archivos de programa/O'\''Hara/agent-deck.exe' --statusline");
            assert_eq!(
                command_for(exe, true),
                r"& 'C:\Archivos de programa\O''Hara\agent-deck.exe' --statusline | Write-Output"
            );
        } else {
            assert_eq!(bash, r"'/Apps/O'\''Hara/agent-deck' --statusline");
        }
    }

    #[test]
    fn project_status_line_wins_over_user() {
        let base = std::env::temp_dir().join(format!("agentdeck-statusline-{}", std::process::id()));
        let (project, config) = (base.join("proyecto"), base.join("config"));
        std::fs::create_dir_all(project.join(".claude")).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        let find = || {
            user_status_line(Some(&project), Some(&config))
                .map(|e| e["command"].as_str().unwrap().to_string())
        };
        assert_eq!(find(), None);
        std::fs::write(config.join("settings.json"), r#"{"statusLine":{"type":"command","command":"usuario"}}"#).unwrap();
        assert_eq!(find().as_deref(), Some("usuario"));
        // Un settings de proyecto sin statusLine no tapa al del usuario.
        std::fs::write(project.join(".claude/settings.json"), r#"{"model":"opus"}"#).unwrap();
        assert_eq!(find().as_deref(), Some("usuario"));
        std::fs::write(project.join(".claude/settings.local.json"), r#"{"statusLine":{"command":"local"}}"#).unwrap();
        assert_eq!(find().as_deref(), Some("local"));
        let _ = std::fs::remove_dir_all(&base);
    }
}
