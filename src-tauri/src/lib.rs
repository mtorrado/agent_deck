mod agents;
mod claude;
mod files;
mod hooks;
mod notify;
mod pet;
mod pty;
mod scanner;
mod shell;
mod statusline;
mod updates;
mod util;
mod worktrees;

use std::sync::Mutex;
use tauri::{Emitter, Manager};

/// Carpeta pedida al arrancar con `--here` (se consume una sola vez).
struct LaunchDir(Mutex<Option<String>>);

/// Hace parpadear el ícono en la barra de tareas (cuando una sesión pide atención
/// y la ventana no tiene foco).
#[tauri::command]
fn request_attention(window: tauri::WebviewWindow) {
    let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
}

#[tauri::command]
fn home_dir() -> Option<String> {
    util::home_dir().map(|home| home.to_string_lossy().into_owned())
}

#[tauri::command]
fn launch_dir(state: tauri::State<'_, LaunchDir>) -> Option<String> {
    state.0.lock().unwrap().take()
}

pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    // Invocado por Claude Code como hook: reenviar el evento a la app y salir.
    if args.iter().any(|a| a == hooks::HOOK_FLAG) {
        hooks::run_client();
        return;
    }
    // Invocado como `statusLine` de Claude Code: lo mismo, con el uso de la sesión.
    if args.iter().any(|a| a == statusline::FLAG) {
        statusline::run_client();
        return;
    }
    #[cfg(not(windows))]
    agents::adopt_login_shell_path();
    let cwd = std::env::current_dir()
        .ok()
        .map(|p| p.to_string_lossy().into_owned());
    let launch_dir_arg = shell::here_dir(&args, cwd);

    let mut builder = tauri::Builder::default();
    // Solo en builds de desarrollo: AGENTDECK_DEV_MULTI permite una segunda instancia,
    // para probar sin tocar la que el usuario tenga abierta.
    let allow_multi = cfg!(debug_assertions) && std::env::var_os("AGENTDECK_DEV_MULTI").is_some();
    if !allow_multi {
        // Debe ir primero: si ya hay una instancia, esta le pasa el pedido y termina.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            util::show_main(app);
            if let Some(dir) = shell::here_dir(&argv, Some(cwd)) {
                let _ = app.emit("open-request", dir);
            }
        }));
    }
    // En Windows el menú global también se adjunta a la mascota sin marco.
    // La ventana principal ya ofrece Configuración y Ctrl+, en la interfaz.
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
            let menu = Menu::default(app)?;
            if let Some(parent) = menu.items()?.first().and_then(|item| item.as_submenu()).cloned() {
                let settings = MenuItem::with_id(
                    app, "deck-settings", "Settings…", true, Some("CmdOrCtrl+Comma"),
                )?;
                parent.insert_items(&[&settings, &PredefinedMenuItem::separator(app)?], 2)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "deck-settings" {
                util::show_main(app);
                let _ = app.emit_to("main", "open-settings", ());
            }
        });
    #[cfg(not(windows))]
    let builder = builder.plugin(tauri_plugin_notification::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::Sessions::default())
        .manage(pty::LaunchGate::default())
        .manage(LaunchDir(Mutex::new(launch_dir_arg)))
        .manage(claude::ClaudeVersion::default())
        .manage(pet::Pet::default())
        .on_window_event(|window, event| {
            // Sin la ventana principal la mascota no tiene nada que mostrar, y como es
            // una ventana más, dejaría la app abierta.
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                pet::close(window.app_handle());
            }
        })
        .setup(|app| {
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(tauri::include_image!("icons/window.png"))?;
            }
            notify::register(app.handle());
            app.manage(hooks::start(app.handle()));
            shell::register_context_menu();
            pty::spawn_monitor(app.handle().clone());
            // La versión de Claude Code decide qué hooks se registran: se averigua ya,
            // para no demorar la primera sesión.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let version = updates::Cli::Claude.installed();
                let state = handle.state::<claude::ClaudeVersion>();
                let mut known = state.0.lock().unwrap();
                if known.is_none() {
                    *known = version;
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            agents::list_agents,
            updates::cli_versions,
            worktrees::workspace_branch,
            pty::create_session,
            pty::write_session,
            pty::resize_session,
            pty::close_session,
            request_attention,
            home_dir,
            launch_dir,
            notify::notify,
            pet::set_pet,
            pet::pet_regions,
            pet::pet_focus,
            shell::open_folder,
            shell::open_path,
            shell::open_url,
            files::list_dir,
            files::create_entry,
            files::copy_into,
            files::is_directory,
            files::folder_of,
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar AgentDeck");
}
