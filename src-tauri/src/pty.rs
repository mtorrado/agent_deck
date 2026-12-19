//! Sesiones de terminal (ConPTY) y detección de "trabajando" / "esperando respuesta".
//!
//! Heurística de estado, independiente del CLI:
//!  - Los agentes animan un spinner mientras trabajan, así que hay salida continua.
//!  - Si la salida se sostiene más de `BUSY_AFTER`, la sesión pasa a "working".
//!  - Si después queda en silencio `IDLE_AFTER`, pasa a "waiting". Se marca con
//!    `attention` cuando la ráfaga fue larga (trabajo real, no un redibujado) o
//!    cuando el programa hizo sonar la campana / mandó una notificación OSC.
//!  - La salida que llega justo después de una tecla se considera eco y no cuenta.

use crate::{
    agents,
    claude::ClaudeVersion,
    hooks,
    scanner::Scanner,
    updates::Cli,
    util::{self, err},
    worktrees::{self, Workspace},
};
use base64::Engine;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};

const IDLE_AFTER: Duration = Duration::from_millis(1200);
const BUSY_AFTER: Duration = Duration::from_millis(600);
const ECHO_WINDOW: Duration = Duration::from_millis(150);
const ATTENTION_MIN_BUSY: Duration = Duration::from_millis(1500);
const MONITOR_TICK: Duration = Duration::from_millis(200);

#[derive(PartialEq)]
enum Phase {
    Working,
    Waiting,
}

struct Activity {
    phase: Phase,
    /// Inicio de la ráfaga de salida en curso (si la hay).
    burst_start: Option<Instant>,
    last_output: Instant,
    last_input: Option<Instant>,
    bell: bool,
    scanner: Scanner,
    title: String,
}

pub struct Session {
    workspace: Option<Workspace>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    activity: Arc<Mutex<Activity>>,
}

pub type Sessions = Arc<Mutex<HashMap<String, Arc<Session>>>>;

#[derive(Serialize, Clone)]
struct OutputEvent<'a> {
    id: &'a str,
    /// Bytes crudos del PTY en base64.
    data: String,
}

#[derive(Serialize, Clone)]
struct StateEvent<'a> {
    id: &'a str,
    state: &'static str,
    attention: bool,
}

#[derive(Serialize, Clone)]
struct TitleEvent<'a> {
    id: &'a str,
    title: &'a str,
}

#[derive(Serialize, Clone)]
struct ExitEvent<'a> {
    id: &'a str,
    code: Option<u32>,
}

#[derive(Default)]
pub struct LaunchGate(Mutex<()>);

#[derive(Serialize)]
pub struct Started {
    workspace: Option<Workspace>,
    error: Option<String>,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn create_session(
    app: AppHandle,
    id: String,
    agent: String,
    args: Option<String>,
    cwd: Option<String>,
    saved_workspace: Option<Workspace>,
    cols: u16,
    rows: u16,
) -> Result<Started, String> {
    tauri::async_runtime::spawn_blocking(move || {
        start_session(app, id, agent, args, cwd, saved_workspace, cols, rows)
    })
    .await
    .map_err(err)?
}

// Mantener el bloqueo de arranque hasta registrar el proceso, sin retener
// el mutex de los PTY mientras Git prepara el checkout.
#[allow(clippy::too_many_arguments)]
fn start_session(
    app: AppHandle,
    id: String,
    agent: String,
    args: Option<String>,
    cwd: Option<String>,
    saved_workspace: Option<Workspace>,
    cols: u16,
    rows: u16,
) -> Result<Started, String> {
    let sessions = app.state::<Sessions>();
    let hook_server = app.state::<hooks::HookServer>();
    let claude_version = app.state::<ClaudeVersion>();
    let gate = app.state::<LaunchGate>();
    let _guard = gate.0.lock().map_err(err)?;
    let active = {
        let running = sessions.lock().map_err(err)?;
        if running.contains_key(&id) {
            return Err("Esta sesión ya está en ejecución.".into());
        }
        running
            .values()
            .filter_map(|s| s.workspace.clone())
            .collect::<Vec<_>>()
    };
    let cwd = cwd
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(util::home_dir)
        .ok_or("No encontré la carpeta de trabajo")?;
    // Las tareas de actualización no admiten programas ni argumentos del frontend.
    let update = match agent.as_str() {
        "claude-update" => Some(Cli::Claude),
        "codex-update" => Some(Cli::Codex),
        _ => None,
    };
    let (program, mut argv, prefix) = if let Some(cli) = update {
        cli.plan().ok_or("No se pudo identificar el instalador del CLI.")?.command()
    } else {
        let (program, mut argv) = agents::command_line(&agent)?;
        argv.extend(agents::split_args(args.as_deref().unwrap_or_default()));
        (program, argv, None)
    };

    // Claude Code: registrar los hooks que avisan cuándo terminó o necesita algo.
    if agent == "claude" && !argv.iter().any(|a| a == "--settings") {
        // Los eventos nuevos solo van a versiones que los conocen.
        let version = claude_version.get_or_detect();
        if let Some(path) = hook_server.settings_for(version.as_deref()) {
            argv.push("--settings".into());
            argv.push(path.to_string_lossy().into_owned());
        }
    }

    let mut cmd = CommandBuilder::new(&program);
    cmd.args(&argv);
    if let Some(prefix) = prefix {
        cmd.env("npm_config_prefix", prefix.as_os_str());
    }
    // Los hooks heredan esto y así saben a qué sesión y a qué app avisar.
    cmd.env(hooks::ENV_SESSION, &id);
    cmd.env(hooks::ENV_PORT, hook_server.port.to_string());
    cmd.env(hooks::ENV_TOKEN, &hook_server.token);
    for marker in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"] {
        cmd.env_remove(marker);
    }
    // El panel es xterm.js también sobre ConPTY. El proceso padre puede
    // ser una app gráfica sin TERM o una tarea que heredó TERM=dumb.
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // Una app abierta desde Finder no trae las variables de una terminal.
    #[cfg(not(windows))]
    {
        if std::env::var_os("LANG").is_none() {
            cmd.env("LANG", "en_US.UTF-8");
        }
    }
    // Si AgentDeck se lanzó desde dentro de una sesión de Claude Code, no heredar
    // sus marcas de entorno a los agentes hijos.
    for marker in [
        "CLAUDECODE",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_CHILD_SESSION",
    ] {
        cmd.env_remove(marker);
    }

    let pair = native_pty_system()
        .openpty(PtySize {
            rows: rows.max(2),
            cols: cols.max(2),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(err)?;
    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = pair.master.take_writer().map_err(err)?;
    let storage = app.path().app_local_data_dir().map_err(err)?.join("worktrees");
    let workspace = if update.is_some() {
        None
    } else {
        worktrees::prepare(&cwd, saved_workspace.as_ref(), &active, &storage)?
    };
    cmd.cwd(workspace.as_ref().map(|w| &w.cwd).unwrap_or(&cwd));
    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(child) => child,
        Err(e) => {
            return Ok(Started {
                workspace,
                error: Some(format!("No pude iniciar «{program}»: {e}")),
            })
        }
    };
    drop(pair.slave);
    let now = Instant::now();
    let activity = Arc::new(Mutex::new(Activity {
        phase: Phase::Working,
        burst_start: Some(now),
        last_output: now,
        last_input: None,
        bell: false,
        scanner: Scanner::default(),
        title: String::new(),
    }));
    let session = Arc::new(Session {
        workspace: workspace.clone(),
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        killer: Mutex::new(child.clone_killer()),
        activity: activity.clone(),
    });
    sessions.lock().unwrap().insert(id.clone(), session);

    // Lector: reenvía la salida al frontend y registra actividad.
    let (reader_done_tx, reader_done_rx) = mpsc::channel::<()>();
    {
        let app = app.clone();
        let id = id.clone();
        thread::spawn(move || {
            let b64 = base64::engine::general_purpose::STANDARD;
            let mut buf = [0u8; 16 * 1024];
            loop {
                let n = match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                let chunk = &buf[..n];
                let new_title = {
                    let now = Instant::now();
                    let mut a = activity.lock().unwrap();
                    let scan = a.scanner.feed(chunk);
                    a.bell |= scan.bell;
                    let is_echo = a
                        .last_input
                        .is_some_and(|t| now.duration_since(t) < ECHO_WINDOW);
                    if !is_echo {
                        a.last_output = now;
                        a.burst_start.get_or_insert(now);
                    }
                    match scan.title {
                        Some(t) if t != a.title => {
                            a.title = t.clone();
                            Some(t)
                        }
                        _ => None,
                    }
                };
                let _ = app.emit("pty-output", OutputEvent { id: &id, data: b64.encode(chunk) });
                if let Some(title) = new_title {
                    let _ = app.emit("session-title", TitleEvent { id: &id, title: &title });
                }
            }
            let _ = reader_done_tx.send(());
        });
    }

    // Esperador: cuando el proceso termina, cierra el PTY y avisa.
    {
        let sessions = sessions.inner().clone();
        let app = app.clone();
        thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code());
            // Soltar la sesión cierra el ConPTY, lo que desbloquea al lector.
            sessions.lock().unwrap().remove(&id);
            // Dar tiempo a que salga la última salida antes del aviso de fin.
            let _ = reader_done_rx.recv_timeout(Duration::from_secs(2));
            let _ = app.emit("session-exit", ExitEvent { id: &id, code });
        });
    }
    Ok(Started {
        workspace,
        error: None,
    })
}

fn get(sessions: &Sessions, id: &str) -> Option<Arc<Session>> {
    sessions.lock().unwrap().get(id).cloned()
}

#[tauri::command]
pub fn write_session(sessions: State<'_, Sessions>, id: String, data: String) -> Result<(), String> {
    let Some(session) = get(&sessions, &id) else {
        return Ok(()); // la sesión ya terminó
    };
    session.activity.lock().unwrap().last_input = Some(Instant::now());
    let mut writer = session.writer.lock().unwrap();
    writer.write_all(data.as_bytes()).map_err(err)?;
    writer.flush().map_err(err)
}

#[tauri::command]
pub fn resize_session(
    sessions: State<'_, Sessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let Some(session) = get(&sessions, &id) else {
        return Ok(());
    };
    // El redibujado que provoca el resize no es actividad del agente.
    session.activity.lock().unwrap().last_input = Some(Instant::now());
    let result = session.master.lock().unwrap().resize(PtySize {
        rows: rows.max(2),
        cols: cols.max(2),
        pixel_width: 0,
        pixel_height: 0,
    });
    result.map_err(err)
}

#[tauri::command]
pub fn close_session(sessions: State<'_, Sessions>, id: String) -> Result<(), String> {
    if let Some(session) = get(&sessions, &id) {
        // El hilo esperador se encarga de limpiar y emitir `session-exit`.
        let _ = session.killer.lock().unwrap().kill();
    }
    Ok(())
}

/// Hilo único que evalúa las transiciones de estado de todas las sesiones.
pub fn spawn_monitor(app: AppHandle) {
    let sessions = app.state::<Sessions>().inner().clone();
    thread::spawn(move || loop {
        thread::sleep(MONITOR_TICK);
        let snapshot: Vec<(String, Arc<Session>)> = sessions
            .lock()
            .unwrap()
            .iter()
            .map(|(id, s)| (id.clone(), s.clone()))
            .collect();
        let now = Instant::now();
        for (id, session) in snapshot {
            let event = step(&mut session.activity.lock().unwrap(), now);
            if let Some((state, attention)) = event {
                let _ = app.emit("session-state", StateEvent { id: &id, state, attention });
            }
        }
    });
}

/// Avanza la máquina de estados de una sesión. Devuelve el evento a emitir, si hay.
fn step(a: &mut Activity, now: Instant) -> Option<(&'static str, bool)> {
    let quiet = now.duration_since(a.last_output) >= IDLE_AFTER;
    match a.phase {
        Phase::Working if quiet => {
            let busy = a
                .burst_start
                .map(|s| a.last_output.duration_since(s))
                .unwrap_or_default();
            let attention = a.bell || busy >= ATTENTION_MIN_BUSY;
            a.phase = Phase::Waiting;
            a.burst_start = None;
            a.bell = false;
            Some(("waiting", attention))
        }
        Phase::Waiting => {
            if quiet {
                // Ráfaga corta (redibujado, eco) que no llegó a ser "trabajo".
                a.burst_start = None;
                if a.bell {
                    a.bell = false;
                    return Some(("waiting", true));
                }
                None
            } else if a
                .burst_start
                .is_some_and(|s| now.duration_since(s) >= BUSY_AFTER)
            {
                a.phase = Phase::Working;
                Some(("working", false))
            } else {
                None
            }
        }
        Phase::Working => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn activity(phase: Phase, t0: Instant) -> Activity {
        Activity {
            phase,
            burst_start: None,
            last_output: t0,
            last_input: None,
            bell: false,
            scanner: Scanner::default(),
            title: String::new(),
        }
    }

    const fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn long_burst_then_silence_asks_for_attention() {
        let t0 = Instant::now();
        let mut a = activity(Phase::Waiting, t0);
        a.burst_start = Some(t0);
        a.last_output = t0 + ms(700);
        assert_eq!(step(&mut a, t0 + ms(700)), Some(("working", false)));
        a.last_output = t0 + ms(5000);
        assert_eq!(step(&mut a, t0 + ms(5100)), None);
        assert_eq!(step(&mut a, t0 + ms(6300)), Some(("waiting", true)));
        assert_eq!(step(&mut a, t0 + ms(6500)), None);
    }

    #[test]
    fn short_redraw_never_becomes_working() {
        let t0 = Instant::now();
        let mut a = activity(Phase::Waiting, t0);
        a.burst_start = Some(t0);
        a.last_output = t0 + ms(100);
        assert_eq!(step(&mut a, t0 + ms(200)), None);
        assert_eq!(step(&mut a, t0 + ms(1400)), None);
        assert!(a.burst_start.is_none());
    }

    #[test]
    fn brief_work_ends_without_attention_unless_bell() {
        let t0 = Instant::now();
        let mut a = activity(Phase::Working, t0);
        a.burst_start = Some(t0);
        a.last_output = t0 + ms(800);
        assert_eq!(step(&mut a, t0 + ms(2100)), Some(("waiting", false)));

        let mut b = activity(Phase::Waiting, t0);
        b.bell = true;
        assert_eq!(step(&mut b, t0 + ms(1300)), Some(("waiting", true)));
        assert!(!b.bell);
    }
}
