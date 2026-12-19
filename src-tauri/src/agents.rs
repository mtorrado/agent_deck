//! Catálogo de CLIs conocidos y resolución de ejecutables en el PATH.

use serde::Serialize;
use std::path::{Path, PathBuf};

struct AgentDef {
    id: &'static str,
    label: &'static str,
    /// Nombres de ejecutable candidatos, en orden de preferencia.
    programs: &'static [&'static str],
    default_args: &'static [&'static str],
}

const AGENTS: &[AgentDef] = &[
    AgentDef { id: "claude", label: "Claude Code", programs: &["claude"], default_args: &[] },
    AgentDef { id: "codex", label: "Codex", programs: &["codex"], default_args: &[] },
    // Reemplazo de Gemini CLI (comando `agy`).
    AgentDef { id: "antigravity", label: "Antigravity", programs: &["agy"], default_args: &[] },
    AgentDef { id: "copilot", label: "GitHub Copilot", programs: &["copilot"], default_args: &[] },
    AgentDef { id: "cursor", label: "Cursor Agent", programs: &["cursor-agent"], default_args: &[] },
    #[cfg(windows)]
    AgentDef { id: "shell", label: "PowerShell", programs: &["pwsh", "powershell"], default_args: &["-NoLogo"] },
    #[cfg(windows)]
    AgentDef { id: "cmd", label: "CMD", programs: &["cmd"], default_args: &[] },
    // Shell de login, para que cargue el perfil del usuario como una terminal normal.
    #[cfg(not(windows))]
    AgentDef { id: "shell", label: "Terminal", programs: &["zsh", "bash", "sh"], default_args: &["-l"] },
];

#[derive(Serialize)]
pub struct AgentInfo {
    id: &'static str,
    label: &'static str,
    available: bool,
    path: Option<String>,
}

#[tauri::command]
pub fn list_agents() -> Vec<AgentInfo> {
    AGENTS
        .iter()
        .map(|a| {
            let path = a.programs.iter().find_map(|p| resolve(p));
            AgentInfo {
                id: a.id,
                label: a.label,
                available: path.is_some(),
                path: path.map(|p| p.to_string_lossy().into_owned()),
            }
        })
        .collect()
}

/// Devuelve (programa, argumentos) listos para lanzar en el PTY.
pub fn command_line(agent: &str) -> Result<(String, Vec<String>), String> {
    let def = AGENTS
        .iter()
        .find(|a| a.id == agent)
        .ok_or_else(|| format!("Agente desconocido: {agent}"))?;
    let path = def.programs.iter().find_map(|p| resolve(p)).ok_or_else(|| {
        format!("No encontré «{}» en el PATH. ¿Está instalado?", def.programs[0])
    })?;
    let args: Vec<String> = def.default_args.iter().map(|s| s.to_string()).collect();

    // El lanzador de npm prepara el entorno y selecciona el paquete nativo.
    // Ejecutarlo con Node evita que cmd.exe interprete argumentos de la sesión.
    #[cfg(windows)]
    if agent == "codex" {
        if let Some(entry) = codex_npm_entry(&path) {
            let local_node = path.with_file_name("node.exe");
            let node = if local_node.is_file() { Some(local_node) } else { resolve("node") };
            if let Some(node) = node {
                return Ok(executable(node, vec![entry.to_string_lossy().into_owned()]));
            }
        }
    }
    Ok(executable(path, args))
}

pub fn executable(path: PathBuf, args: Vec<String>) -> (String, Vec<String>) {
    // Los shims .cmd/.bat (típicos de npm) no se pueden lanzar directo con CreateProcess.
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let path_str = path.to_string_lossy().into_owned();
    if ext == "cmd" || ext == "bat" {
        let mut full = vec!["/d".to_string(), "/c".to_string(), path_str];
        full.extend(args);
        ("cmd.exe".into(), full)
    } else {
        (path_str, args)
    }
}

#[cfg(windows)]
pub fn codex_npm_entry(shim: &Path) -> Option<PathBuf> {
    if !shim.extension()?.eq_ignore_ascii_case("cmd") {
        return None;
    }
    let js = shim.parent()?.join("node_modules/@openai/codex/bin/codex.js");
    js.is_file().then_some(js)
}

// El PATH heredado de Codex Desktop puede anteponer su ejecutable interno.
// Conservá el orden entre instalaciones del CLI independientes.
#[cfg(windows)]
fn codex_for_terminal(candidates: impl Iterator<Item = PathBuf>) -> Option<PathBuf> {
    let mut fallback = None;
    for candidate in candidates {
        let dir = candidate.parent()?;
        let desktop = dir.ends_with("app/resources")
            || dir.parent().is_some_and(|p| p.ends_with("OpenAI/Codex/bin"));
        if !desktop {
            return Some(candidate);
        }
        fallback.get_or_insert(candidate);
    }
    // Incluso las ventanas abiertas antes de instalar el CLI pueden encontrarlo.
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let standalone = PathBuf::from(local).join("Programs/OpenAI/Codex/bin/codex.exe");
        if standalone.is_file() {
            return Some(standalone);
        }
    }
    if let Some(roaming) = std::env::var_os("APPDATA") {
        let npm = PathBuf::from(roaming).join("npm/codex.cmd");
        if npm.is_file() && codex_npm_entry(&npm).is_some() {
            return Some(npm);
        }
    }
    fallback
}

/// Busca un ejecutable por nombre en el PATH (o lo valida si ya es una ruta).
pub fn resolve(name: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    const EXTS: &[&str] = &["exe", "cmd", "bat", "com"];

    // En Unix los ejecutables no llevan extensión: alcanza con que el archivo exista
    // y tenga permiso de ejecución.
    #[cfg(not(windows))]
    let with_exts = |base: &Path| -> Option<PathBuf> {
        use std::os::unix::fs::PermissionsExt;
        let meta = std::fs::metadata(base).ok()?;
        (meta.is_file() && meta.permissions().mode() & 0o111 != 0).then(|| base.to_path_buf())
    };
    #[cfg(windows)]
    let with_exts = |base: &Path| -> Option<PathBuf> {
        if base.extension().is_some() && base.is_file() {
            return Some(base.to_path_buf());
        }
        EXTS.iter().find_map(|ext| {
            let mut s = base.as_os_str().to_owned();
            s.push(".");
            s.push(ext);
            let candidate = PathBuf::from(s);
            candidate.is_file().then_some(candidate)
        })
    };

    let as_path = Path::new(name);
    if as_path.components().count() > 1 {
        return with_exts(as_path);
    }
    let path_var = std::env::var_os("PATH")?;
    let mut candidates = std::env::split_paths(&path_var)
        .filter(|dir| !dir.as_os_str().is_empty())
        .filter_map(|dir| with_exts(&dir.join(name)));
    #[cfg(windows)]
    if name == "codex" {
        return codex_for_terminal(candidates);
    }
    candidates.next()
}

/// Las apps gráficas de macOS (abiertas desde Finder o el Dock) arrancan con un PATH
/// mínimo, sin Homebrew ni npm, así que no encontrarían ningún agente. Esto toma el
/// PATH real del shell de login del usuario. Los PTY lo heredan.
#[cfg(not(windows))]
pub fn adopt_login_shell_path() {
    use std::{
        process::{Command, Stdio},
        sync::mpsc,
        thread,
        time::Duration,
    };

    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        // `env` en vez de `echo $PATH`: da el mismo formato en zsh, bash y fish.
        let out = Command::new(shell)
            .args(["-ilc", "env"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        let _ = tx.send(out);
    });
    // Un perfil de shell lento o roto no debe impedir que la app abra.
    let Ok(Ok(out)) = rx.recv_timeout(Duration::from_secs(5)) else {
        return;
    };
    let text = String::from_utf8_lossy(&out.stdout);
    if let Some(path) = text.lines().rev().find_map(|l| l.strip_prefix("PATH=")) {
        if !path.is_empty() {
            std::env::set_var("PATH", path);
        }
    }
}

/// Separa una línea de comando en argumentos respetando comillas dobles.
pub fn split_args(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut has_token = false;
    for c in line.chars() {
        match c {
            '"' => {
                in_quotes = !in_quotes;
                has_token = true;
            }
            c if c.is_whitespace() && !in_quotes => {
                if has_token {
                    out.push(std::mem::take(&mut cur));
                    has_token = false;
                }
            }
            c => {
                cur.push(c);
                has_token = true;
            }
        }
    }
    if has_token {
        out.push(cur);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{command_line, split_args, AGENTS};

    #[test]
    fn only_catalog_agents_can_be_launched() {
        assert!(AGENTS.iter().any(|a| a.id == "shell"));
        #[cfg(windows)]
        assert!(AGENTS.iter().any(|a| a.id == "cmd"));
        for id in ["custom", "claude-update", "codex-update", "arbitrary-program"] {
            assert!(command_line(id).unwrap_err().contains("Agente desconocido"));
        }
    }

    #[cfg(windows)]
    #[test]
    fn codex_prefers_cli_over_desktop_but_respects_cli_order() {
        use super::codex_for_terminal;
        use std::path::PathBuf;
        let candidates = [
            r"C:\WindowsApps\OpenAI.Codex_1\app\resources\codex.exe",
            r"C:\Local\OpenAI\Codex\bin\0123\codex.exe",
            r"C:\My Tools\npm\codex.cmd",
            r"C:\Tools\codex.exe",
        ].map(PathBuf::from);
        assert_eq!(codex_for_terminal(candidates.into_iter()), Some(PathBuf::from(r"C:\My Tools\npm\codex.cmd")));
    }

    #[test]
    fn splits_with_quotes() {
        assert_eq!(
            split_args(r#"claude --resume "mi sesión"  -p """#),
            vec!["claude", "--resume", "mi sesión", "-p", ""]
        );
        assert!(split_args("   ").is_empty());
    }
}
