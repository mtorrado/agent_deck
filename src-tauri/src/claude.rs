//! Versión de Claude Code: la instalada y la última publicada.
//!
//! La instalada decide qué hooks se registran (los eventos nuevos solo en versiones
//! que los conocen). La publicada permite ofrecer la actualización con `claude update`.

use crate::agents;
use serde::Serialize;
use std::{
    process::{Command, Stdio},
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};
use tauri::State;

/// Primera versión con el hook `PostModelSwitch` (ver el CHANGELOG de Claude Code).
const MODEL_SWITCH_HOOK_SINCE: &str = "2.1.251";
/// Última versión publicada en npm: el mismo número para todos los métodos de instalación.
const REGISTRY_URL: &str = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";

/// Versión instalada, detectada al arrancar (None: todavía no se sabe o no hay Claude).
#[derive(Default)]
pub struct ClaudeVersion(pub Mutex<Option<String>>);

impl ClaudeVersion {
    /// La versión conocida o, si todavía no se detectó, la detecta ahora.
    pub fn get_or_detect(&self) -> Option<String> {
        if let Some(v) = self.0.lock().unwrap().clone() {
            return Some(v);
        }
        let detected = installed();
        *self.0.lock().unwrap() = detected.clone();
        detected
    }
}

/// ¿Esta versión ya conoce el evento `PostModelSwitch`?
pub fn supports_model_switch_hook(version: &str) -> bool {
    !newer(MODEL_SWITCH_HOOK_SINCE, version)
}

/// Versión de Claude Code instalada, según `claude --version`.
pub fn installed() -> Option<String> {
    let (program, mut args) = agents::command_line("claude", None).ok()?;
    args.push("--version".into());
    parse_version(&run_quiet(&program, &args, Duration::from_secs(20))?)
}

/// Última versión publicada. Usa curl, que viene con Windows 10+ y con macOS.
fn latest() -> Option<String> {
    // Solo en builds de desarrollo: simular una versión nueva para probar el aviso.
    if cfg!(debug_assertions) {
        if let Ok(fake) = std::env::var("AGENTDECK_FAKE_CLAUDE_LATEST") {
            return parse_version(&fake);
        }
    }
    let args = ["-fsSL", "--max-time", "8", REGISTRY_URL].map(String::from);
    let body = run_quiet("curl", &args, Duration::from_secs(12))?;
    let json: serde_json::Value = serde_json::from_str(&body).ok()?;
    parse_version(json.get("version")?.as_str()?)
}

/// Corre un programa sin ventana y devuelve su salida, o None si falla o tarda demasiado.
fn run_quiet(program: &str, args: &[String], timeout: Duration) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = cmd.spawn().ok()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    let out = rx.recv_timeout(timeout).ok()?.ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Primer número de versión del texto: "2.1.334 (Claude Code)" → "2.1.334".
fn parse_version(text: &str) -> Option<String> {
    text.split_whitespace()
        .map(|w| w.trim_start_matches('v'))
        .find(|w| w.contains('.') && w.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())))
        .map(str::to_string)
}

/// ¿`a` es más nueva que `b`? Compara número por número ("2.1.10" > "2.1.9").
fn newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| v.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (a, b) = (parts(a), parts(b));
    (0..a.len().max(b.len()))
        .map(|i| (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0)))
        .find(|(x, y)| x != y)
        .is_some_and(|(x, y)| x > y)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Versions {
    installed: Option<String>,
    latest: Option<String>,
    update_available: bool,
}

/// Versión instalada y última publicada. `refresh` vuelve a leer la instalada
/// (p. ej. después de actualizar).
#[tauri::command]
pub async fn claude_versions(state: State<'_, ClaudeVersion>, refresh: bool) -> Result<Versions, String> {
    let known = if refresh { None } else { state.0.lock().unwrap().clone() };
    let (installed, latest) = tauri::async_runtime::spawn_blocking(move || {
        let latest = thread::spawn(latest);
        (known.or_else(installed), latest.join().ok().flatten())
    })
    .await
    .map_err(|e| e.to_string())?;
    if installed.is_some() {
        *state.0.lock().unwrap() = installed.clone();
    }
    let update_available = matches!((&installed, &latest), (Some(i), Some(l)) if newer(l, i));
    Ok(Versions { installed, latest, update_available })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_compares_versions() {
        assert_eq!(parse_version("2.1.334 (Claude Code)").as_deref(), Some("2.1.334"));
        assert_eq!(parse_version("Claude Code v2.0.1").as_deref(), Some("2.0.1"));
        assert_eq!(parse_version("sin versión"), None);
        assert!(newer("2.1.10", "2.1.9"));
        assert!(newer("2.2.0", "2.1.334"));
        assert!(!newer("2.1.334", "2.1.334"));
        assert!(!newer("2.1.250", "2.1.251"));
        assert!(supports_model_switch_hook("2.1.251"));
        assert!(supports_model_switch_hook("2.1.334"));
        assert!(!supports_model_switch_hook("2.1.250"));
        assert!(!supports_model_switch_hook("1.0.100"));
    }
}
