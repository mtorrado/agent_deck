//! Panel de archivos: listar una carpeta, crear archivos y carpetas, y copiar lo
//! que se suelta desde el explorador del sistema.

use crate::util::{self, err};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
    /// Ignorado por git (`node_modules`, `target`…): el panel lo muestra atenuado.
    ignored: bool,
}

/// Contenido de una carpeta: primero las subcarpetas, después los archivos, por nombre.
#[tauri::command(async)]
pub fn list_dir(path: String) -> Result<Vec<Entry>, String> {
    let dir = Path::new(&path);
    let mut entries: Vec<Entry> = fs::read_dir(dir)
        .map_err(|e| format!("No pude leer la carpeta: {e}"))?
        .flatten()
        .filter_map(|item| {
            let name = item.file_name().to_string_lossy().into_owned();
            // Los datos internos de git no son parte del proyecto.
            if name == ".git" {
                return None;
            }
            // `metadata` sigue los enlaces: un enlace a carpeta se lista como carpeta.
            let is_dir = fs::metadata(item.path()).map(|m| m.is_dir()).unwrap_or(false);
            Some(Entry {
                name,
                path: item.path().to_string_lossy().into_owned(),
                is_dir,
                ignored: false,
            })
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    let ignored = git_ignored(dir, &entries);
    for e in &mut entries {
        e.ignored = ignored.contains(&e.name);
    }
    Ok(entries)
}

/// Nombres de `entries` que git ignora. Vacío si la carpeta no es un repositorio o
/// git no está instalado.
fn git_ignored(dir: &Path, entries: &[Entry]) -> HashSet<String> {
    if entries.is_empty() {
        return HashSet::new();
    }
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .args(["check-ignore", "--stdin", "-z"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    util::no_window(&mut cmd);
    let Ok(mut child) = cmd.spawn() else {
        return HashSet::new();
    };
    // La barra final le dice a git que es una carpeta (para patrones como `target/`).
    let mut input = Vec::new();
    for e in entries {
        input.extend_from_slice(e.name.as_bytes());
        if e.is_dir {
            input.push(b'/');
        }
        input.push(0);
    }
    // Se escribe desde otro hilo: si git llena su salida antes de leer toda la
    // entrada, escribir y leer en el mismo hilo se trabaría.
    let stdin = child.stdin.take();
    let writer = thread::spawn(move || {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(&input);
        }
    });
    let out = child.wait_with_output();
    let _ = writer.join();
    let Ok(out) = out else {
        return HashSet::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .split('\0')
        .map(|name| name.trim_end_matches('/').to_string())
        .filter(|name| !name.is_empty())
        .collect()
}

/// Un nombre de archivo suelto: sin separadores ni referencias a otras carpetas.
fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.chars().any(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control())
}

/// Crea un archivo vacío o una carpeta dentro de `dir`. Devuelve su ruta.
#[tauri::command]
pub fn create_entry(dir: String, name: String, is_dir: bool) -> Result<String, String> {
    let name = name.trim();
    if !valid_name(name) {
        return Err(format!("«{name}» no es un nombre válido."));
    }
    let parent = Path::new(&dir);
    if !parent.is_dir() {
        return Err(format!("La carpeta no existe: {dir}"));
    }
    let target = parent.join(name);
    if target.exists() {
        return Err(format!("Ya existe «{name}» en esta carpeta."));
    }
    if is_dir {
        fs::create_dir(&target).map_err(err)?;
    } else {
        // `create_new` falla si alguien lo creó entretanto, en vez de pisarlo.
        fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(err)?;
    }
    Ok(target.to_string_lossy().into_owned())
}

/// Ruta libre dentro de `dir` para `name`: si ya existe, prueba "nombre (2).ext", etc.
fn free_target(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    // Un nombre como ".env" no tiene extensión: el punto inicial es parte del nombre.
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|candidate| !candidate.exists())
        .expect("siempre hay un nombre libre")
}

/// Copia un archivo o una carpeta entera. Dentro de una carpeta, los enlaces a otras
/// carpetas no se siguen: uno que apunte hacia arriba haría una copia sin fin.
fn copy_recursive(src: &Path, dest: &Path) -> std::io::Result<()> {
    let kind = fs::symlink_metadata(src)?.file_type();
    if kind.is_dir() {
        fs::create_dir(dest)?;
        for item in fs::read_dir(src)? {
            let item = item?;
            copy_recursive(&item.path(), &dest.join(item.file_name()))?;
        }
    } else if !(kind.is_symlink() && fs::metadata(src).is_ok_and(|m| m.is_dir())) {
        fs::copy(src, dest)?;
    }
    Ok(())
}

/// Copia archivos y carpetas a `dest_dir` sin pisar nada: ante un nombre repetido,
/// la copia se guarda con un sufijo. Devuelve las rutas creadas.
#[tauri::command(async)]
pub fn copy_into(sources: Vec<String>, dest_dir: String) -> Result<Vec<String>, String> {
    let dest = fs::canonicalize(&dest_dir).map_err(|_| format!("La carpeta no existe: {dest_dir}"))?;
    if !dest.is_dir() {
        return Err(format!("No es una carpeta: {dest_dir}"));
    }
    let mut created = Vec::new();
    for source in sources {
        let src = fs::canonicalize(&source).map_err(|_| format!("No existe: {source}"))?;
        let name = src
            .file_name()
            .ok_or_else(|| format!("No se puede copiar: {source}"))?
            .to_string_lossy()
            .into_owned();
        // Soltar algo en la carpeta donde ya está no hace nada.
        if src.parent() == Some(dest.as_path()) {
            continue;
        }
        if dest.starts_with(&src) {
            return Err(format!("No se puede copiar «{name}» dentro de sí misma."));
        }
        let target = free_target(&dest, &name);
        copy_recursive(&src, &target).map_err(|e| format!("No pude copiar «{name}»: {e}"))?;
        created.push(target.to_string_lossy().into_owned());
    }
    Ok(created)
}

#[tauri::command]
pub async fn is_directory(path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || Path::new(&path).is_dir())
        .await
        .map_err(err)
}

/// Carpeta para una sesión nueva a partir de algo soltado en la barra lateral:
/// la carpeta misma, o la que contiene al archivo. `None` si la ruta no existe.
#[tauri::command]
pub fn folder_of(path: String) -> Option<String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).ok()?;
    let dir = if meta.is_dir() { p } else { p.parent()? };
    Some(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("agentdeck-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_names_that_escape_the_folder() {
        for bad in ["", ".", "..", "a/b", "a\\b", "c:x", "que?"] {
            assert!(!valid_name(bad), "{bad}");
        }
        for good in ["notas.md", ".env", "Mi carpeta"] {
            assert!(valid_name(good), "{good}");
        }
    }

    #[test]
    fn create_entry_never_overwrites() {
        let dir = scratch("create");
        let d = dir.to_string_lossy().into_owned();
        let file = create_entry(d.clone(), "notas.md".into(), false).unwrap();
        assert!(Path::new(&file).is_file());
        assert!(create_entry(d.clone(), "notas.md".into(), false).is_err());
        let sub = create_entry(d.clone(), "docs".into(), true).unwrap();
        assert!(Path::new(&sub).is_dir());
        assert!(create_entry(d, "../afuera".into(), false).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn copy_keeps_both_on_name_clash_and_copies_folders() {
        let dir = scratch("copy");
        let src = dir.join("origen");
        let dest = dir.join("destino");
        fs::create_dir_all(src.join("sub")).unwrap();
        fs::create_dir_all(&dest).unwrap();
        fs::write(src.join("a.txt"), "nuevo").unwrap();
        fs::write(src.join("sub").join("b.txt"), "b").unwrap();
        fs::write(dest.join("a.txt"), "viejo").unwrap();
        let s = |p: PathBuf| p.to_string_lossy().into_owned();

        copy_into(vec![s(src.join("a.txt")), s(src.join("sub"))], s(dest.clone())).unwrap();
        assert_eq!(fs::read_to_string(dest.join("a.txt")).unwrap(), "viejo");
        assert_eq!(fs::read_to_string(dest.join("a (2).txt")).unwrap(), "nuevo");
        assert_eq!(fs::read_to_string(dest.join("sub").join("b.txt")).unwrap(), "b");
        // El original sigue en su lugar: es una copia, no un movimiento.
        assert!(src.join("a.txt").is_file());

        // En su propia carpeta no se duplica; dentro de sí misma, error.
        assert!(copy_into(vec![s(dest.join("a.txt"))], s(dest.clone())).unwrap().is_empty());
        assert!(copy_into(vec![s(src.clone())], s(src.join("sub"))).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn copy_does_not_follow_folder_links() {
        let dir = scratch("links");
        let src = dir.join("origen");
        let dest = dir.join("destino");
        fs::create_dir_all(&src).unwrap();
        fs::create_dir_all(&dest).unwrap();
        fs::write(src.join("a.txt"), "a").unwrap();
        // Un enlace a la propia carpeta: seguirlo no terminaría nunca.
        std::os::unix::fs::symlink(&src, src.join("bucle")).unwrap();
        let s = |p: PathBuf| p.to_string_lossy().into_owned();
        copy_into(vec![s(src.clone())], s(dest.clone())).unwrap();
        assert!(dest.join("origen").join("a.txt").is_file());
        assert!(!dest.join("origen").join("bucle").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn list_puts_folders_first_and_hides_git() {
        let dir = scratch("list");
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::create_dir_all(dir.join("zeta")).unwrap();
        fs::write(dir.join("Alfa.txt"), "").unwrap();
        fs::write(dir.join("beta.txt"), "").unwrap();
        let names: Vec<String> = list_dir(dir.to_string_lossy().into_owned())
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["zeta", "Alfa.txt", "beta.txt"]);
        fs::remove_dir_all(dir).unwrap();
    }
}
