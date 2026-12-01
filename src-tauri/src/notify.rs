//! Notificaciones nativas de Windows (toasts) cuando un agente queda esperando.

use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};
use tauri_winrt_notification::{Duration, IconCrop, Sound, Toast};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

/// AppUserModelID con el que Windows identifica al emisor del toast.
/// Coincide con el `identifier` de tauri.conf.json (el que usa el instalador).
const APP_ID: &str = "dev.agentdeck.app";
const ICON_PNG: &[u8] = include_bytes!("../icons/128x128.png");

fn icon_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_local_data_dir().ok()?.join("toast-icon.png"))
}

/// Registra el AppUserModelID en HKCU para que los toasts muestren "AgentDeck"
/// con su ícono aunque la app no esté instalada (sin acceso directo en el menú Inicio).
pub fn register(app: &AppHandle) {
    let icon = icon_path(app);
    if let Some(path) = &icon {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, ICON_PNG);
    }
    let key_path = format!(r"Software\Classes\AppUserModelId\{APP_ID}");
    if let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(key_path) {
        let _ = key.set_value("DisplayName", &"AgentDeck");
        if let Some(path) = icon {
            let _ = key.set_value("IconUri", &path.to_string_lossy().into_owned());
        }
    }
}

/// Muestra un toast. Al hacer click, trae la ventana al frente y le pide al
/// frontend que active la sesión `id`.
#[tauri::command]
pub fn notify(app: AppHandle, id: String, title: String, body: String) -> Result<(), String> {
    let mut toast = Toast::new(APP_ID)
        .title(&title)
        .text1(&body)
        .sound(Some(Sound::Default))
        .duration(Duration::Short);
    if let Some(icon) = icon_path(&app).filter(|p| p.is_file()) {
        toast = toast.icon(&icon, IconCrop::Square, "AgentDeck");
    }
    let handle = app.clone();
    toast
        .on_activated(move |_action| {
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = handle.emit("focus-session", &id);
            Ok(())
        })
        .show()
        .map_err(|e| e.to_string())
}
