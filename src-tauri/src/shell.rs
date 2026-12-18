//! Integración con el sistema: el flag `--here`, abrir carpetas en el explorador
//! de archivos y (solo Windows) la entrada "Abrir AgentDeck aquí" del menú
//! contextual del Explorador.

use std::path::Path;
#[cfg(windows)]
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

/// Pide abrir el selector de agente en una carpeta: `--here [carpeta]`.
/// Sin carpeta explícita se usa el directorio desde el que se lanzó el proceso.
pub const HERE_FLAG: &str = "--here";

#[cfg(windows)]
const MENU_LABEL: &str = "Abrir AgentDeck aquí";

/// Carpeta pedida por `--here`, si el flag está presente.
pub fn here_dir(args: &[String], cwd: Option<String>) -> Option<String> {
    let i = args.iter().position(|a| a == HERE_FLAG)?;
    args.get(i + 1)
        // El Explorador pasa `"C:\"` para una raíz y la barra final escapa la comilla.
        .map(|a| a.trim_matches('"').to_string())
        // "C:" sola significa "carpeta actual de la unidad C", no su raíz.
        .map(|a| if a.len() == 2 && a.ends_with(':') { format!("{a}\\") } else { a })
        .filter(|a| !a.is_empty() && Path::new(a).is_dir())
        .or(cwd)
}

/// Registra (o actualiza) la entrada del menú contextual para carpetas y para el
/// fondo de una carpeta, apuntando al ejecutable actual. Solo en builds release,
/// para que un build de desarrollo no pise la ruta.
#[cfg(windows)]
pub fn register_context_menu() {
    if cfg!(debug_assertions) {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let exe = exe.to_string_lossy();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    // %V = carpeta cuyo fondo se clickeó; %1 = carpeta clickeada.
    for (key_path, target) in [
        (r"Software\Classes\Directory\Background\shell\AgentDeck", "%V"),
        (r"Software\Classes\Directory\shell\AgentDeck", "%1"),
    ] {
        let Ok((key, _)) = hkcu.create_subkey(key_path) else {
            continue;
        };
        let _ = key.set_value("", &MENU_LABEL);
        let _ = key.set_value("Icon", &format!("\"{exe}\""));
        if let Ok((command, _)) = key.create_subkey("command") {
            let _ = command.set_value("", &format!("\"{exe}\" {HERE_FLAG} \"{target}\""));
        }
    }
}

/// Solo Windows tiene esta entrada de menú contextual.
#[cfg(not(windows))]
pub fn register_context_menu() {}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn open_directory_rejects_files_and_missing_paths() {
        let file = std::env::current_exe().unwrap();
        for path in [file.clone(), file.join("missing")] {
            let path = path.to_str().unwrap();
            assert_eq!(open_directory(path), Err(format!("La carpeta no existe: {path}")));
        }
    }

    #[test]
    fn no_flag_no_dir() {
        assert_eq!(here_dir(&args(&["app.exe"]), Some("C:\\x".into())), None);
    }

    #[test]
    fn flag_alone_uses_cwd() {
        assert_eq!(
            here_dir(&args(&["app.exe", "--here"]), Some("C:\\x".into())),
            Some("C:\\x".into())
        );
    }

    #[test]
    fn explicit_dir_wins_and_tolerates_stray_quote() {
        let tmp = std::env::temp_dir().to_string_lossy().into_owned();
        assert_eq!(
            here_dir(&args(&["app.exe", "--here", &tmp]), Some("C:\\x".into())),
            Some(tmp.clone())
        );
        assert_eq!(
            here_dir(&args(&["app.exe", "--here", &format!("{tmp}\"")]), None),
            Some(tmp)
        );
        // Raíz de unidad tal como la entrega el Explorador (`"C:\"` → `C:"`).
        #[cfg(windows)]
        assert_eq!(
            here_dir(&args(&["app.exe", "--here", "C:\""]), None),
            Some("C:\\".into())
        );
        // Una ruta inexistente cae al directorio de trabajo.
        assert_eq!(
            here_dir(&args(&["app.exe", "--here", "Z:\\no\\existe"]), Some("C:\\x".into())),
            Some("C:\\x".into())
        );
    }
}

/// Abre una carpeta en el explorador de archivos del sistema (Explorador, Finder…).
#[tauri::command]
pub async fn open_folder(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_directory(&path))
        .await
        .map_err(|error| error.to_string())?
}

fn open_directory(path: &str) -> Result<(), String> {
    if !Path::new(path).is_dir() {
        return Err(format!("La carpeta no existe: {path}"));
    }
    #[cfg(windows)]
    return open_directory_windows(path);
    #[cfg(not(windows))]
    open_with_system(path)
}

#[cfg(windows)]
fn open_directory_windows(path: &str) -> Result<(), String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };

    // Pedir la apertura al shell sin lanzar un explorer.exe por cada clic.
    let directory: Vec<u16> = path.encode_utf16().chain([0]).collect();
    // SAFETY: la ruta validada termina en NUL y vive durante toda la llamada.
    // Cada inicialización COM exitosa se balancea en el mismo hilo.
    let result = unsafe {
        let status = CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
        if status < 0 {
            return open_with_system(path);
        }
        let result = ShellExecuteW(
            null_mut(),
            windows_sys::w!("open"),
            directory.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        );
        CoUninitialize();
        result as isize
    };
    if result <= 32 {
        return open_with_system(path);
    }
    Ok(())
}

/// Abre un archivo con el programa que el sistema tenga asociado a su tipo.
#[tauri::command]
pub fn open_path(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err(format!("No existe: {path}"));
    }
    open_with_system(&path)
}

/// Abre una URL http(s) o mailto en el navegador / cliente predeterminado.
#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err(format!("Solo se abren enlaces web: {url}"));
    }
    open_with_system(&url)
}

fn open_with_system(path: &str) -> Result<(), String> {
    let program = if cfg!(windows) {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("No pude abrirlo: {e}"))
}
