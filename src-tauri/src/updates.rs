//! Detección y actualización de CLI mediante acciones predefinidas.
use crate::{agents, claude::ClaudeVersion, util};
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};
use tauri::State;

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Cli {
    Claude,
    Codex,
}

impl Cli {
    fn name(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    pub fn installed(self) -> Option<String> {
        let (program, mut args) = agents::command_line(self.name()).ok()?;
        args.push("--version".into());
        parse_version(&run_quiet(&program, &args, Duration::from_secs(20))?)
    }

    fn latest(self) -> Option<String> {
        let (key, url) = match self {
            Self::Claude => (
                "AGENTDECK_FAKE_CLAUDE_LATEST",
                "https://registry.npmjs.org/@anthropic-ai/claude-code/latest",
            ),
            Self::Codex => (
                "AGENTDECK_FAKE_CODEX_LATEST",
                "https://registry.npmjs.org/@openai/codex/latest",
            ),
        };
        if cfg!(debug_assertions) {
            if let Ok(fake) = std::env::var(key) {
                return parse_version(&fake);
            }
        }
        let args = ["-fsSL", "--max-time", "8", url].map(String::from);
        let body = run_quiet("curl", &args, Duration::from_secs(12))?;
        let json: serde_json::Value = serde_json::from_str(&body).ok()?;
        parse_version(json.get("version")?.as_str()?)
    }

    pub fn plan(self) -> Option<Plan> {
        let path = agents::resolve(self.name())?;
        let real = path.canonicalize().ok()?;
        let cask = match self {
            Self::Claude => "claude-code",
            Self::Codex => "codex",
        };
        if real
            .ancestors()
            .any(|dir| dir.ends_with(Path::new("Caskroom").join(cask)))
        {
            return Some(Plan::Brew(agents::resolve("brew")?, cask));
        }
        match self {
            Self::Claude => Some(Plan::Claude(path)),
            Self::Codex => Some(Plan::Npm(
                agents::resolve("npm")?,
                npm_prefix(&path, &real)?,
            )),
        }
    }
}

// El prefijo global por defecto de npm puede apuntar a otra instalación.
fn npm_prefix(path: &Path, real: &Path) -> Option<PathBuf> {
    let bin = path.parent()?;
    #[cfg(not(windows))]
    {
        let prefix = bin.parent()?;
        let entry = prefix.join("lib/node_modules/@openai/codex/bin/codex.js");
        if bin.ends_with("bin") && entry.canonicalize().ok()? == real {
            return Some(prefix.to_owned());
        }
    }
    #[cfg(windows)]
    {
        let entry = bin.join("node_modules/@openai/codex/bin/codex.js");
        if real.extension()?.eq_ignore_ascii_case("cmd") && entry.is_file() {
            return Some(bin.to_owned());
        }
    }
    None
}

pub enum Plan {
    Claude(PathBuf),
    Npm(PathBuf, PathBuf),
    Brew(PathBuf, &'static str),
}

impl Plan {
    fn label(&self) -> String {
        match self {
            Self::Claude(_) => "claude update".into(),
            Self::Npm(_, prefix) => {
                format!("npm install -g @openai/codex@latest · {}", prefix.display())
            }
            Self::Brew(_, cask) => format!("brew upgrade --cask {cask}"),
        }
    }

    pub fn command(self) -> (String, Vec<String>, Option<PathBuf>) {
        let (path, args, prefix) = match self {
            Self::Claude(path) => (path, vec!["update"], None),
            Self::Npm(path, prefix) => (
                path,
                vec!["install", "-g", "@openai/codex@latest"],
                Some(prefix),
            ),
            Self::Brew(path, cask) => (path, vec!["upgrade", "--cask", cask], None),
        };
        let (program, args) =
            agents::executable(path, args.into_iter().map(String::from).collect());
        (program, args, prefix)
    }
}

/// Corre un programa sin ventana y devuelve su salida, o None si falla o tarda demasiado.
fn run_quiet(program: &str, args: &[String], timeout: Duration) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    util::no_window(&mut cmd);
    let child = cmd.spawn().ok()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    let out = rx.recv_timeout(timeout).ok()?.ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Primer número de versión del texto: "2.1.334 (Claude Code)" → "2.1.334".
fn parse_version(text: &str) -> Option<String> {
    text.split_whitespace()
        .map(|w| w.trim_start_matches('v'))
        .find(|w| {
            w.contains('.')
                && w.split('.')
                    .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        })
        .map(str::to_string)
}

/// ¿`a` es más nueva que `b`? Compara número por número ("2.1.10" > "2.1.9").
pub fn newer(a: &str, b: &str) -> bool {
    let parts = |v: &str| {
        v.split('.')
            .map(|p| p.parse::<u64>().unwrap_or(0))
            .collect::<Vec<_>>()
    };
    let (a, b) = (parts(a), parts(b));
    (0..a.len().max(b.len()))
        .map(|i| {
            (
                a.get(i).copied().unwrap_or(0),
                b.get(i).copied().unwrap_or(0),
            )
        })
        .find(|(x, y)| x != y)
        .is_some_and(|(x, y)| x > y)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Versions {
    installed: Option<String>,
    latest: Option<String>,
    update_available: bool,
    command: Option<String>,
}

#[tauri::command]
pub async fn cli_versions(
    state: State<'_, ClaudeVersion>,
    cli: Cli,
    refresh: bool,
) -> Result<Versions, String> {
    let known = if cli == Cli::Claude && !refresh {
        state.0.lock().unwrap().clone()
    } else {
        None
    };
    let info = tauri::async_runtime::spawn_blocking(move || {
        let latest = thread::spawn(move || cli.latest());
        let installed = known.or_else(|| cli.installed());
        let latest = latest.join().ok().flatten();
        let update_available = matches!((&installed, &latest), (Some(i), Some(l)) if newer(l, i));
        let command = cli.plan().map(|plan| plan.label());
        Versions {
            installed,
            latest,
            update_available,
            command,
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    if cli == Cli::Claude && info.installed.is_some() {
        *state.0.lock().unwrap() = info.installed.clone();
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_compares_versions() {
        assert_eq!(
            parse_version("2.1.334 (Claude Code)").as_deref(),
            Some("2.1.334")
        );
        assert_eq!(
            parse_version("Claude Code v2.0.1").as_deref(),
            Some("2.0.1")
        );
        assert_eq!(parse_version("sin versión"), None);
        assert!(newer("2.1.10", "2.1.9"));
        assert!(newer("2.2.0", "2.1.334"));
        assert!(!newer("2.1.334", "2.1.334"));
        assert!(!newer("2.1.250", "2.1.251"));
        assert_eq!(
            parse_version("codex-cli 0.178.0").as_deref(),
            Some("0.178.0")
        );
        assert!(newer("0.180.0", "0.99.0"));
        assert_eq!(parse_version("codex-cli 0.180.0-alpha.1"), None);
    }

    #[test]
    fn codex_prefix_matches_the_selected_installation() {
        let prefix = std::env::temp_dir().join(format!("deck npm {}", uuid::Uuid::new_v4()));
        #[cfg(windows)]
        let (path, entry) = (
            prefix.join("codex.cmd"),
            prefix.join("node_modules/@openai/codex/bin/codex.js"),
        );
        #[cfg(not(windows))]
        let (path, entry) = (
            prefix.join("bin/codex"),
            prefix.join("lib/node_modules/@openai/codex/bin/codex.js"),
        );
        std::fs::create_dir_all(entry.parent().unwrap()).unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&entry, "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&entry, &path).unwrap();
        #[cfg(windows)]
        std::fs::write(&path, "").unwrap();
        let real = path.canonicalize().unwrap();
        assert_eq!(npm_prefix(&path, &real), Some(prefix.clone()));
        assert_eq!(npm_prefix(&path, &prefix.join("other.exe")), None);
        std::fs::remove_dir_all(prefix).unwrap();
    }

    #[test]
    fn update_programs_and_prefix_are_fixed() {
        let (cmd, args, prefix) = Plan::Npm("npm.cmd".into(), "mi carpeta".into()).command();
        assert_eq!(cmd, "cmd.exe");
        assert_eq!(
            args,
            [
                "/d",
                "/c",
                "npm.cmd",
                "install",
                "-g",
                "@openai/codex@latest"
            ]
        );
        assert_eq!(prefix, Some("mi carpeta".into()));
        assert_eq!(Plan::Claude("claude".into()).command().1, ["update"]);
        assert_eq!(
            Plan::Brew("brew".into(), "codex").command().1,
            ["upgrade", "--cask", "codex"]
        );
        assert!(npm_prefix(Path::new("unknown"), Path::new("unknown")).is_none());
    }
}
