import { t } from "./i18n.js";
// El catálogo sobrevive al cierre de pestañas. Las carpetas y ramas las administra Git.
export function savedWorktrees() {
  try {
    const items = JSON.parse(localStorage.getItem("worktrees") ?? "[]");
    return items.filter(w => w?.source && w.root && w.cwd && w.repo);
  } catch { return []; }
}

export function rememberWorktree(workspace) {
  if (!workspace?.source) return;
  const others = savedWorktrees().filter(w => w.root !== workspace.root);
  try {
    localStorage.setItem("worktrees", JSON.stringify([workspace, ...others]));
  } catch {
    return t("No pude guardar el acceso local. El worktree sigue registrado en Git.");
  }
}

export function branchLabel(workspace) {
  if (!workspace) return "";
  const branch = workspace.branch ?? t("HEAD separado");
  return workspace.source ? "Worktree · " + branch : t("Rama · ") + branch;
}

export function describeWorkspace(workspace) {
  if (!workspace) return "";
  const lines = [branchLabel(workspace), workspace.root];
  if (workspace.source) {
    lines.push(t("Origen: ") + workspace.source, t("Commit inicial: ") + workspace.base,
      t("Los cambios sin commit del origen no se copian al worktree."));
  }
  return lines.join("\n");
}
