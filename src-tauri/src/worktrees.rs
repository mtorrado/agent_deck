//! La identidad del repositorio es su directorio Git común. Cada checkout
//! tiene su propia raíz, incluida la carpeta original.
use crate::util::{err, no_window};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub repo: PathBuf,
    pub root: PathBuf,
    pub cwd: PathBuf,
    pub branch: Option<String>,
    pub base: Option<String>,
    pub source: Option<PathBuf>,
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    no_window(&mut cmd);
    let output = cmd
        .current_dir(dir)
        .args(args)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env_remove("GIT_COMMON_DIR")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("No pude ejecutar Git en {}: {e}", dir.display()))?;
    if !output.status.success() {
        return Err(format!(
            "Git en {}: {}",
            dir.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(String::from_utf8(output.stdout)
        .map_err(err)?
        .trim_end_matches(['\r', '\n'])
        .to_owned())
}

#[tauri::command]
pub async fn workspace_branch(workspace: Workspace) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let current = inspect(&workspace.cwd)?.ok_or("No se encontró el repositorio")?;
        if current.repo != workspace.repo || current.root != workspace.root {
            return Err("El checkout cambió de ubicación".into());
        }
        Ok(current.branch)
    })
    .await
    .map_err(err)?
}

fn inspect(cwd: &Path) -> Result<Option<Workspace>, String> {
    if !cwd.is_dir() {
        return Err(format!("La carpeta no existe: {}", cwd.display()));
    }
    let physical = fs::canonicalize(cwd).map_err(err)?;
    let mut found = false;
    for ancestor in physical.ancestors() {
        if ancestor.join(".git").try_exists().map_err(err)? {
            found = true;
            break;
        }
    }
    if !found {
        return Ok(None);
    }
    let root = PathBuf::from(git(cwd, &["rev-parse", "--show-toplevel"])?);
    let common = git(cwd, &["rev-parse", "--git-common-dir"])?;
    let repo = fs::canonicalize(cwd.join(common)).map_err(err)?;
    let head = git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])
        .or_else(|_| git(cwd, &["symbolic-ref", "--short", "HEAD"]))?;
    let branch = (head != "HEAD").then_some(head);
    Ok(Some(Workspace {
        repo,
        root,
        cwd: cwd.to_owned(),
        branch,
        base: None,
        source: None,
    }))
}

/// El llamador serializa la detección, la creación y el registro del PTY.
/// Ningún camino de error limpia una rama o una carpeta del usuario.
pub fn prepare(
    cwd: &Path,
    saved: Option<&Workspace>,
    active: &[Workspace],
    storage: &Path,
) -> Result<Option<Workspace>, String> {
    let Some(mut workspace) = inspect(cwd)? else {
        if saved.is_some() {
            return Err(format!(
                "La carpeta guardada ya no es un checkout Git: {}",
                cwd.display()
            ));
        }
        return Ok(None);
    };
    if let Some(previous) = saved {
        if previous.repo != workspace.repo || previous.root != workspace.root || previous.cwd != workspace.cwd
        {
            return Err(format!(
                "La carpeta guardada cambió de repositorio o worktree: {}",
                cwd.display()
            ));
        }
        if !active
            .iter()
            .any(|w| w.repo == workspace.repo && w.root == workspace.root)
        {
            workspace.base = previous.base.clone();
            workspace.source = previous.source.clone();
            return Ok(Some(workspace));
        }
        if previous.source.is_some() {
            return Err(format!(
                "El worktree guardado ya está en uso: {}",
                previous.root.display()
            ));
        }
    }
    if !active.iter().any(|w| w.repo == workspace.repo) {
        return Ok(Some(workspace));
    }
    let base = git(&workspace.root, &["rev-parse", "--verify", "HEAD^{commit}"])
        .map_err(|e| format!("La sesión simultánea necesita un commit de partida. {e}"))?;
    let physical = fs::canonicalize(cwd).map_err(err)?;
    let original = fs::canonicalize(&workspace.root).map_err(err)?;
    let relative = physical.strip_prefix(&original).map_err(err)?;
    if !relative.as_os_str().is_empty() {
        let path = relative.to_str().ok_or("Ruta de proyecto no válida")?;
        let spec = format!("{}:{}", base, path.replace(std::path::MAIN_SEPARATOR, "/"));
        if git(&workspace.root, &["cat-file", "-t", &spec]).as_deref() != Ok("tree") {
            return Err(format!(
                "La subcarpeta {path} no está en el commit actual. Abrí la raíz o guardala en un commit."
            ));
        }
    }
    // Evitar crear archivos dentro del proyecto (por ejemplo, un repo en HOME).
    let parent = storage
        .ancestors()
        .find(|p| p.exists())
        .ok_or("No existe la ruta de worktrees")?;
    if fs::canonicalize(parent).map_err(err)?.starts_with(&original) {
        return Err("El destino de worktrees está dentro del proyecto. No se creó la sesión.".into());
    }
    fs::create_dir_all(storage).map_err(err)?;
    let name = Uuid::new_v4().simple().to_string();
    let branch = format!("agentdeck/{}", &name[..12]);
    // Git para Windows interpreta el prefijo verbatim de canonicalize como
    // //?/C:/... Usar la ruta convencional solo si representa el mismo destino,
    // tanto para worktree add como para la raíz que se guarda al restaurar.
    let destination_path = storage.join(&name[..12]);
    let root = dunce::simplified(&destination_path).to_owned();
    let destination = root.to_str().ok_or("Ruta de worktree no válida")?;
    if root.try_exists().map_err(err)? {
        return Err(format!("El destino ya existe: {destination}. Volvé a intentar."));
    }
    git(
        &workspace.root,
        &["worktree", "add", "--no-track", "-b", &branch, destination, &base],
    )
    .map_err(|e| {
        format!("Falló la creación de {branch} en {destination}. Revisá Git antes de reintentar. {e}")
    })?;
    let target = root.join(relative);
    if !target.is_dir()
        || !fs::canonicalize(&target)
            .map_err(err)?
            .starts_with(fs::canonicalize(&root).map_err(err)?)
    {
        return Err(format!(
            "No pude abrir la subcarpeta. Se conservó {branch} en {destination}."
        ));
    }
    workspace.source = Some(workspace.root);
    workspace.root = root;
    workspace.cwd = target;
    workspace.base = Some(base);
    workspace.branch = Some(branch);
    Ok(Some(workspace))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Project {
        base: PathBuf,
        repo: PathBuf,
        storage: PathBuf,
    }

    impl Project {
        fn new() -> Self {
            let base = std::env::temp_dir().join(format!("deck test {}", Uuid::new_v4()));
            fs::create_dir(&base).unwrap();
            let base = base.canonicalize().unwrap();
            let repo = base.join("proyecto ñ");
            fs::create_dir(&repo).unwrap();
            git(&repo, &["init", "-b", "main"]).unwrap();
            git(&repo, &["config", "user.name", "Test"]).unwrap();
            git(&repo, &["config", "user.email", "test@example.invalid"]).unwrap();
            git(&repo, &["config", "commit.gpgsign", "false"]).unwrap();
            let storage = base.join("worktrees");
            Self { base, repo, storage }
        }
        fn commit(&self) {
            fs::create_dir(self.repo.join("src")).unwrap();
            fs::write(self.repo.join("src/a"), "base").unwrap();
            git(&self.repo, &["add", "src/a"]).unwrap();
            git(&self.repo, &["commit", "-m", "base"]).unwrap();
        }
        fn first(&self) -> Workspace {
            prepare(&self.repo, None, &[], &self.storage).unwrap().unwrap()
        }
        fn refs(&self) -> String {
            git(&self.repo, &["show-ref", "--heads"]).unwrap()
        }
    }

    impl Drop for Project {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.base);
        }
    }

    #[test]
    fn canonical_storage_round_trips_through_git_and_saved_workspace() {
        let p = Project::new();
        p.commit();
        let first = p.first();
        let storage = p.base.join("almacén de sesiones");
        fs::create_dir(&storage).unwrap();
        let canonical = storage.canonicalize().unwrap();
        #[cfg(windows)]
        assert!(canonical.to_string_lossy().starts_with(r"\\?\"));

        let created = prepare(&p.repo, None, &[first], &canonical)
            .unwrap()
            .unwrap();
        assert_eq!(
            created.root.parent().unwrap().canonicalize().unwrap(),
            canonical
        );
        assert_eq!(created.root, inspect(&created.cwd).unwrap().unwrap().root);
        #[cfg(windows)]
        assert!(!created.root.to_string_lossy().starts_with(r"\\?\"));

        let saved = serde_json::to_string(&created).unwrap();
        let restored: Workspace = serde_json::from_str(&saved).unwrap();
        let reopened = prepare(&restored.cwd, Some(&restored), &[], &storage)
            .unwrap()
            .unwrap();
        assert_eq!(reopened.root, created.root);
        assert_eq!(reopened.branch, created.branch);
    }

    #[test]
    fn concurrent_sessions_use_head_and_leave_original_and_index_untouched() {
        let p = Project::new();
        p.commit();
        let before = p.refs();
        let first = p.first();
        assert_eq!(before, p.refs());
        assert_eq!(first.cwd, p.repo);
        assert!(!p.storage.exists());
        fs::write(p.repo.join("src/a"), "staged").unwrap();
        git(&p.repo, &["add", "src/a"]).unwrap();
        fs::write(p.repo.join("src/a"), "local").unwrap();
        fs::write(p.repo.join("untracked"), "x").unwrap();
        let status = git(&p.repo, &["status", "--porcelain"]).unwrap();
        let second = prepare(&p.repo.join("src"), None, &[first.clone()], &p.storage)
            .unwrap()
            .unwrap();
        assert_eq!(second.cwd, second.root.join("src"));
        assert_eq!(fs::read_to_string(second.cwd.join("a")).unwrap(), "base");
        assert!(!second.root.join("untracked").exists());
        assert_eq!(
            git(&second.cwd, &["rev-parse", "HEAD"]).unwrap(),
            git(&p.repo, &["rev-parse", "HEAD"]).unwrap()
        );
        assert_eq!(second.repo, first.repo);
        let third = prepare(&second.cwd, None, &[first, second.clone()], &p.storage)
            .unwrap()
            .unwrap();
        assert_ne!(second.branch, third.branch);
        assert_ne!(second.root, third.root);
        assert_eq!(status, git(&p.repo, &["status", "--porcelain"]).unwrap());
        assert_eq!(git(&p.repo, &["show", ":src/a"]).unwrap(), "staged");
        assert_eq!(fs::read_to_string(p.repo.join("src/a")).unwrap(), "local");
    }

    #[test]
    fn restore_in_reverse_order_preserves_dirty_worktree_and_rejects_stale_paths() {
        let p = Project::new();
        p.commit();
        let first = p.first();
        let second = prepare(&p.repo, None, &[first.clone()], &p.storage)
            .unwrap()
            .unwrap();
        let refs = p.refs();
        fs::write(second.root.join("src/a"), "trabajo").unwrap();
        let restored = prepare(&second.cwd, Some(&second), &[], &p.storage)
            .unwrap()
            .unwrap();
        assert_eq!(restored.root, second.root);
        let original = prepare(&first.cwd, Some(&first), &[restored.clone()], &p.storage)
            .unwrap()
            .unwrap();
        assert_eq!(original.root, first.root);
        assert_eq!(fs::read_to_string(second.root.join("src/a")).unwrap(), "trabajo");
        assert!(prepare(&second.cwd, Some(&second), &[restored], &p.storage).is_err());
        assert!(prepare(&first.cwd, Some(&second), &[], &p.storage).is_err());
        assert!(prepare(&p.base.join("missing"), Some(&second), &[], &p.storage).is_err());
        assert_eq!(refs, p.refs());
    }

    #[test]
    fn non_git_unborn_and_untracked_subdirectory() {
        let p = Project::new();
        let first = p.first();
        assert!(prepare(&p.base, None, &[first.clone()], &p.storage)
            .unwrap()
            .is_none());
        assert!(prepare(&p.repo, None, &[first], &p.storage).is_err());
        assert!(!p.storage.exists());
        p.commit();
        fs::create_dir(p.repo.join("local")).unwrap();
        let refs = p.refs();
        assert!(prepare(&p.repo.join("local"), None, &[p.first()], &p.storage).is_err());
        assert!(prepare(&p.repo, None, &[p.first()], &p.repo.join("bad")).is_err());
        assert_eq!(refs, p.refs());
    }

    #[test]
    fn detached_head_other_repositories_and_release() {
        let p = Project::new();
        p.commit();
        git(&p.repo, &["checkout", "--detach"]).unwrap();
        let first = p.first();
        assert!(first.branch.is_none());
        let other = Project::new();
        let independent = prepare(&other.repo, None, &[first.clone()], &other.storage)
            .unwrap()
            .unwrap();
        assert_eq!(independent.cwd, other.repo);
        let second = prepare(&p.repo, None, &[first], &p.storage).unwrap().unwrap();
        assert!(second.branch.unwrap().starts_with("agentdeck/"));
        let refs = p.refs();
        assert_eq!(p.first().cwd, p.repo);
        assert_eq!(refs, p.refs());
    }

    #[test]
    fn git_ref_conflict_never_overwrites_an_existing_branch_or_falls_back() {
        let p = Project::new();
        p.commit();
        git(&p.repo, &["branch", "agentdeck"]).unwrap();
        let refs = p.refs();
        let result = prepare(&p.repo, None, &[p.first()], &p.storage);
        assert!(result.unwrap_err().contains("Falló la creación"));
        assert_eq!(p.refs(), refs);
        assert_eq!(p.first().branch.as_deref(), Some("main"));
    }

    #[test]
    fn restoring_a_renamed_branch_keeps_its_untracked_files() {
        let p = Project::new();
        p.commit();
        let first = p.first();
        let worktree = prepare(&p.repo, None, &[first.clone()], &p.storage)
            .unwrap()
            .unwrap();
        git(&worktree.root, &["branch", "-m", "renamed"]).unwrap();
        fs::write(worktree.root.join("pending"), "untracked").unwrap();
        let persisted = serde_json::to_string(&worktree).unwrap();
        let saved = serde_json::from_str(&persisted).unwrap();
        let restored = prepare(&worktree.cwd, Some(&saved), &[first], &p.storage)
            .unwrap()
            .unwrap();
        assert_eq!(restored.branch.as_deref(), Some("renamed"));
        assert_eq!(restored.base, worktree.base);
        assert_eq!(
            fs::read_to_string(restored.root.join("pending")).unwrap(),
            "untracked"
        );
    }
}
