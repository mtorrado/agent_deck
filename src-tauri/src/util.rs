//! Utilidades compartidas por varios módulos.

use std::{path::PathBuf, process::Command};

/// Convierte un error en el texto que se le muestra al usuario.
pub fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Carpeta personal del usuario.
pub fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}

/// Para procesos auxiliares (git, curl, claude…): en Windows somos una app sin
/// consola, y sin esto cada uno abriría una ventana que parpadea.
pub fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}
