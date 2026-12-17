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
    return "No pude guardar el acceso local. El worktree sigue registrado en Git.";
  }
}

export function branchLabel(workspace) {
  if (!workspace) return "";
  const branch = workspace.branch ?? "HEAD separado";
  return workspace.source ? "Worktree · " + branch : "Rama · " + branch;
}

export function describeWorkspace(workspace) {
  if (!workspace) return "";
  const lines = [branchLabel(workspace), workspace.root];
  if (workspace.source) {
    lines.push("Origen: " + workspace.source, "Commit inicial: " + workspace.base,
      "Los cambios sin commit del origen no se copian al worktree.");
  }
  return lines.join("\n");
}
