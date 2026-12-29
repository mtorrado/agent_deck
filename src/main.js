import { language, translateMarkup, t } from "./i18n.js";
import { codexArgs, codexUsage, currentUsage } from "./usage.js";
import { cliNames, createUpdater, verification } from "./updates.js";
import { effective, paint, persist, readAppearance } from "./appearance.js";
import { editAppearance } from "./appearance-editor.js";
import { createFinder, createPalette, trackTitle } from "./productivity.js";
import { clearPromptHistory, createPromptHistory } from "./prompt-history.js";
import { fromColumns, mapPanels, measurePanels, panelTarget, splitPanel } from "./splits.js";
import { branchLabel, describeWorkspace, rememberWorktree, savedWorktrees } from "./worktrees.js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
// JetBrains Mono (licencia OFL) viaja dentro de la app: se ve igual en cualquier máquina.
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/400-italic.css";
import "@fontsource/jetbrains-mono/700.css";
import "@fontsource/jetbrains-mono/700-italic.css";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow, currentMonitor } from "@tauri-apps/api/window";
import { LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as pickFolder, ask } from "@tauri-apps/plugin-dialog";
import { logoEl } from "./agents.js";
import { PET_KINDS, petKind } from "./pet/kinds.js";

const $ = (sel) => document.querySelector(sel);
const tabsEl = $("#tabs");
const sidebarEl = $("#sidebar");
const panesEl = $("#panes");
const emptyEl = $("#empty");
const waitingPill = $("#waiting-pill");
const palette = createPalette($("#palette"));
const { open: openFind, close: closeFind } = createFinder($("#find"));

/**
 * id → sesión. Una sesión "guardada" (status "saved") es una pestaña restaurada
 * que todavía no se lanzó: no tiene terminal ni proceso hasta que se la elige.
 * @type {Map<string, any>}
 */
const sessions = new Map();
/** Grupos creados por el usuario, en orden visual: [{id, name, color, collapsed, ids, el, listEl}] */
const groups = [];
let activeId = null;
let agents = []; // [{id, label, available, path}]
let homeDir = "";

const IS_WINDOWS = navigator.userAgent.includes("Windows");
const TERM_FONT = '"JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace';
const TERM_FONT_SIZE = 13; // al 100% de zoom

function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c != null));
  return el;
}

const store = {
  get(key, fallback = "") {
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); } catch { /* sin persistencia */ }
  },
};

const basename = (p) => (p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
const agentLabel = (id) => agents.find((a) => a.id === id)?.label ?? t("Agente");
const isRunning = (s) => s.status === "working" || s.status === "waiting";

// ───────────────────────── Tema ─────────────────────────

const systemDark = matchMedia("(prefers-color-scheme: dark)");
let appearance = readAppearance();
let themeMode = appearance.value.mode;
let terminalTheme;
let resolvedTheme = "dark";

function applyTheme() {
  resolvedTheme = effective(themeMode, systemDark.matches);
  terminalTheme = paint(document.documentElement, resolvedTheme, appearance.value[resolvedTheme]);
  for (const s of sessions.values()) if (s.term) s.term.options.theme = { ...terminalTheme };
  schedulePetSync();
}

function saveAppearance(value) {
  if (appearance.future) return t("Esta configuración requiere una versión más reciente de AgentDeck.");
  if (appearance.damaged && !confirm(t("No se pudo leer la apariencia. ¿Reemplazarla con estos valores?"))) {
    return t("Se conservó la configuración anterior.");
  }
  let mirrored;
  try { mirrored = persist(value); }
  catch { return t("No se pudo guardar la apariencia. Volvé a intentarlo."); }
  appearance = { value };
  themeMode = value.mode;
  syncTheme();
  if (!mirrored) alert(t("Se guardó la apariencia, pero no el modo para versiones anteriores."));
}

function openSettings() {
  if (document.querySelector("dialog[open]")) return;
  hideMenu();
  closeFind();
  editAppearance(appearance.value, systemDark, saveAppearance);
}

function syncTheme() {
  // Barra de título nativa: null = seguir al sistema.
  getCurrentWindow().setTheme(themeMode === "system" ? null : themeMode).catch(() => {});
  applyTheme();
}

systemDark.addEventListener("change", applyTheme);

// ───────────────────── Notificaciones del sistema ─────────────────────

const notifyBtn = $("#notify-toggle");
let notifyOn = store.get("notify", "1") === "1";

function renderNotifyToggle() {
  notifyBtn.classList.toggle("on", notifyOn);
  notifyBtn.setAttribute("aria-pressed", String(notifyOn));
  notifyBtn.title = `${t("Notificaciones del sistema")}: ${notifyOn ? t("activadas") : t("desactivadas")}`;
}

notifyBtn.addEventListener("click", () => {
  notifyOn = !notifyOn;
  store.set("notify", notifyOn ? "1" : "0");
  renderNotifyToggle();
});

// ───────────────────── Barra lateral colapsable ─────────────────────

const sidebarToggle = $("#sidebar-toggle");
let sidebarCollapsed = store.get("sidebar", "") === "collapsed";

/** Colapsada, la barra lateral muestra solo los íconos de cada sesión. */
function setSidebarCollapsed(collapsed) {
  sidebarCollapsed = collapsed;
  document.documentElement.classList.toggle("sidebar-collapsed", collapsed);
  sidebarToggle.title = t(collapsed ? "Expandir barra lateral (Ctrl+Shift+B)" : "Colapsar barra lateral (Ctrl+Shift+B)");
  sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  store.set("sidebar", collapsed ? "collapsed" : "");
}

sidebarToggle.addEventListener("click", () => setSidebarCollapsed(!sidebarCollapsed));
setSidebarCollapsed(sidebarCollapsed);

// ───────────────────── Persistencia de pestañas ─────────────────────

let restoring = false;

function saveState() {
  if (restoring) return;
  const layout = mini ?? { view, weights, activeId };
  const tabs = (ids) => ids.filter((id) => !sessions.get(id).ephemeral).map((id) => {
    const session = sessions.get(id);
    const { name, agent, cwd, args, resumeId, modelChoice } = session;
    const index = layout.view.indexOf(id);
    const panel = index < 0 ? undefined : {
      index, weight: layout.weights[index], focused: layout.activeId === id,
      paused: session.status === "exited" || session.paused,
    };
    return { name, agent, cwd, args, resumeId, modelChoice, workspace: session.workspace, panel, autoName: session.autoName };
  });
  store.set("sessions", JSON.stringify({
    version: 6,
    splits: mapPanels(splits, id => layout.view.indexOf(id)),
    ungrouped: tabs(root.ids),
    groups: groups.map((g) => ({ name: g.name, color: g.color, collapsed: g.collapsed, tabs: tabs(g.ids) })),
  }));
}

function restoreState() {
  let data;
  try { data = JSON.parse(store.get("sessions", "null")); } catch { return; }
  if (!data) return;
  // Formato anterior (un grupo automático por carpeta): se convierte a grupos con nombre.
  if (Array.isArray(data)) {
    data = {
      groups: data.map((g) => ({
        name: basename(g.cwd) || g.cwd,
        collapsed: g.collapsed,
        tabs: (g.tabs ?? []).map((t) => ({ ...t, cwd: g.cwd })),
      })),
    };
  }
  restoring = true;
  const panels = [];
  function restoreTabs(tabs, group) {
    for (const tab of Array.isArray(tabs) ? tabs : []) {
      if (!agents.some(a => a.id === tab?.agent)) continue;
      const session = addSession(tab, { start: false, group });
      const panel = tab.panel;
      if (Number.isSafeInteger(panel?.index) && panel.index >= 0) panels.push({ session, panel });
    }
  }
  restoreTabs(data.ungrouped, root);
  for (const g of Array.isArray(data.groups) ? data.groups : []) {
    if (g) restoreTabs(g.tabs, createGroup(g));
  }
  panels.sort((a, b) => a.panel.index - b.panel.index);
  for (const { session, panel } of panels) {
    view.push(session.id);
    weights.push(Number.isFinite(panel.weight) && panel.weight > 0 ? panel.weight : 1);
    session.paused = !!panel.paused;
    startSession(session, true);
    if (panel.focused) activeId = session.id;
  }
  if (panels.length && [2, 3, 4].includes(data.gridColumns)) {
    // Las filas antiguas pasan a ser divisiones ajustables, sin reservar huecos.
    const rows = new Map();
    for (const { panel, session } of panels) {
      const cell = Number.isSafeInteger(panel.cell) ? panel.cell : panel.index;
      const row = Math.floor(cell / data.gridColumns);
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push(session.id);
    }
    const bands = [...rows.values()].map(ids => fromColumns(ids, ids.map(() => 1)));
    splits = fromColumns(bands, bands.map(() => 1), "y");
  } else if (data.splits != null) {
    const ids = new Map(panels.map(({ panel, session }) => [panel.index, session.id]));
    const restored = mapPanels(data.splits, index => ids.get(index));
    if (restored && measurePanels(restored).panels.size === view.length) splits = restored;
  }
  if (view.length) focusSession(activeId ?? view[0]);
  restoring = false;
}

// ───────────────────── Arrastrar para reordenar ─────────────────────

const dropLine = h("div", { className: "drop-line", hidden: true });
/** Recuadro que muestra dónde quedaría una sesión soltada sobre el área principal. */
const dropBox = h("div", { className: "drop-box", hidden: true });
document.body.append(dropLine, dropBox);
/** true justo después de soltar un arrastre, para ignorar el click que le sigue. */
let suppressClick = false;

/**
 * Arrastre con el puntero. `locate(ev)` devuelve dónde caería el elemento
 * ({ target, line } para una línea de inserción, o { target, box, label } para un
 * recuadro) o null si no hay destino válido;
 * `commit(target)` aplica el movimiento al soltar.
 */
function enableDrag(handle, item, kind, locate, commit) {
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest("button, input")) return;
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let hit = null;

    const move = (ev) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        dragging = true;
        item.classList.add("dragging");
        document.body.classList.add("drag-active", `drag-${kind}`);
      }
      hit = locate(ev);
      dropLine.hidden = !hit?.line;
      dropBox.hidden = !hit?.box;
      if (hit?.line) {
        const { left, width, y } = hit.line;
        Object.assign(dropLine.style, { left: `${left}px`, width: `${width}px`, top: `${y}px` });
      }
      if (hit?.box) {
        const { left, top, width, height } = hit.box;
        Object.assign(dropBox.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
        dropBox.dataset.label = hit.label;
      }
    };

    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!dragging) return;
      item.classList.remove("dragging");
      document.body.classList.remove("drag-active", `drag-${kind}`);
      dropLine.hidden = true;
      dropBox.hidden = true;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (hit) commit(hit.target);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  });
}

/** Primer elemento cuyo punto medio queda por debajo del puntero (o null = al final). */
function firstBelow(els, y) {
  return els.find((el) => {
    const r = el.getBoundingClientRect();
    return y < r.top + r.height / 2;
  }) ?? null;
}

/** Destino de una pestaña arrastrada: cualquier grupo (o la zona sin grupo) y posición. */
function locateTabDrop(ev, dragged) {
  // Zona = el grupo bajo el puntero; si no hay ninguno, el más cercano.
  let zone = root;
  let best = Infinity;
  for (const g of allLists()) {
    const r = g.el.getBoundingClientRect();
    const dist = ev.clientY < r.top ? r.top - ev.clientY : ev.clientY > r.bottom ? ev.clientY - r.bottom : 0;
    if (dist < best) {
      best = dist;
      zone = g;
    }
  }
  const tabs = zone.collapsed ? [] : [...zone.listEl.children].filter((el) => el !== dragged);
  const before = firstBelow(tabs, ev.clientY);
  const box = zone.el.getBoundingClientRect();
  const y = before
    ? before.getBoundingClientRect().top - 3
    : tabs.length ? tabs[tabs.length - 1].getBoundingClientRect().bottom + 1 : box.bottom - 2;
  return {
    target: { group: zone, beforeId: before?.dataset.id },
    line: { left: box.left, width: box.width, y },
  };
}

/** Destino de un grupo arrastrado: entre los demás grupos. */
function locateGroupDrop(ev, dragged) {
  const others = groups.filter((g) => g.el !== dragged);
  if (!others.length) return null;
  const beforeEl = firstBelow(others.map((g) => g.el), ev.clientY);
  const box = tabsEl.getBoundingClientRect();
  const y = beforeEl
    ? beforeEl.getBoundingClientRect().top - 4
    : others[others.length - 1].el.getBoundingClientRect().bottom + 2;
  return {
    target: { before: others.find((g) => g.el === beforeEl) ?? null },
    line: { left: box.left + 8, width: box.width - 16, y },
  };
}

/** Mueve `value` dentro de `list` para que quede delante de `beforeValue` (o al final). */
function moveBefore(list, value, beforeValue) {
  const from = list.indexOf(value);
  if (from >= 0) list.splice(from, 1);
  const i = beforeValue == null ? -1 : list.indexOf(beforeValue);
  if (i < 0) list.push(value);
  else list.splice(i, 0, value);
}

// ───────────────────────── Grupos ─────────────────────────
// Como los grupos de pestañas de un navegador: el usuario los crea, les pone
// nombre y color, y mueve las pestañas libremente entre ellos.

const GROUP_COLORS = ["#8b92a1", "#4c8df6", "#e5534b", "#d9a400", "#3fb68b", "#e36bae", "#a475f9", "#2bb3c0"];

/** Pestañas sin grupo: van arriba de todo, sin encabezado. */
const root = { root: true, ids: [], listEl: h("div", { className: "group-list root-list" }) };
root.el = root.listEl;

const allLists = () => [root, ...groups];
const groupOf = (s) => allLists().find((g) => g.ids.includes(s.id));
const flatIds = () => allLists().flatMap((g) => g.ids);

function createGroup({ name, color, collapsed = false } = {}) {
  const g = {
    id: crypto.randomUUID(),
    name: name || t("Nuevo grupo"),
    // El gris queda para quien lo elija; los automáticos rotan por los colores vivos.
    color: color || GROUP_COLORS[1 + (groups.length % (GROUP_COLORS.length - 1))],
    collapsed,
    ids: [],
    renaming: false,
  };

  const add = h("button", { className: "group-add", title: t("Nueva sesión en este grupo"), textContent: "+" });
  add.addEventListener("click", (e) => { e.stopPropagation(); openDialog(undefined, undefined, g.id); });
  const nameEl = h("span", { className: "group-name" });
  nameEl.addEventListener("dblclick", (e) => { e.stopPropagation(); startGroupRename(g); });
  const head = h("header", { className: "group-head" },
    h("span", { className: "chev", textContent: "›" }),
    h("span", { className: "group-color" }),
    nameEl,
    h("span", { className: "group-dot", title: t("Hay sesiones esperando tu respuesta") }),
    h("span", { className: "group-count" }),
    add,
  );
  head.addEventListener("click", () => { if (!suppressClick && !g.renaming) toggleGroup(g); });
  head.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    showMenu(e.clientX, e.clientY, [
      { label: t("Nueva sesión en este grupo"), action: () => openDialog(undefined, undefined, g.id) },
      { label: t("Renombrar grupo"), action: () => startGroupRename(g) },
      { swatches: GROUP_COLORS, current: g.color, action: (c) => { g.color = c; updateGroup(g); saveState(); } },
      { label: g.collapsed ? "Expandir" : "Contraer", action: () => toggleGroup(g) },
      { separator: true },
      { label: t("Desagrupar"), action: () => ungroup(g) },
      { label: t("Eliminar grupo"), danger: true, action: () => closeGroup(g) },
    ]);
  });
  g.listEl = h("div", { className: "group-list" });
  g.el = h("section", { className: "group" }, head, g.listEl);
  enableDrag(head, g.el, "group", (ev) => locateGroupDrop(ev, g.el), (target) => {
    moveBefore(groups, g, target.before);
    renderGroups();
    saveState();
  });
  groups.push(g);
  renderGroups();
  saveState();
  return g;
}

/** Campo de edición en línea: Enter o salir del campo confirman, Esc cancela. */
function bindInlineInput(input, finish) {
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

function startGroupRename(g) {
  if (g.renaming) return;
  if (sidebarCollapsed) setSidebarCollapsed(false);
  g.renaming = true;
  const input = h("input", { className: "tab-rename", value: g.name, maxLength: 40, spellcheck: false });
  g.el.querySelector(".group-name").replaceChildren(input);
  input.focus();
  input.select();
  const finish = (commit) => {
    if (!g.renaming) return;
    g.renaming = false;
    const value = input.value.trim();
    if (commit && value) g.name = value;
    updateGroup(g);
    saveState();
  };
  bindInlineInput(input, finish);
}

function toggleGroup(g) {
  g.collapsed = !g.collapsed;
  updateGroup(g);
  saveState();
}

function updateGroup(g) {
  if (!g || g.root) return;
  g.el.style.setProperty("--gc", g.color);
  g.el.classList.toggle("collapsed", g.collapsed);
  g.el.classList.toggle("empty", g.ids.length === 0);
  g.el.classList.toggle("attention", g.ids.some((id) => sessions.get(id)?.attention));
  if (!g.renaming) g.el.querySelector(".group-name").textContent = g.name;
  g.el.querySelector(".group-count").textContent = g.ids.length;
  g.el.querySelector(".group-head").title = g.name;
}

/** Mueve una pestaña a `group` (o a `root` para dejarla sin grupo), delante de `beforeId`. */
function moveTab(s, group, beforeId) {
  const from = groupOf(s);
  from.ids.splice(from.ids.indexOf(s.id), 1);
  moveBefore(group.ids, s.id, beforeId);
  renderGroups();
  saveState();
}

/** Disuelve el grupo: sus pestañas quedan sin grupo. */
function ungroup(g) {
  root.ids.push(...g.ids);
  groups.splice(groups.indexOf(g), 1);
  renderGroups();
  saveState();
}

/** Cierra todas las sesiones del grupo y lo elimina. */
async function closeGroup(g) {
  const running = g.ids.filter((id) => isRunning(sessions.get(id))).length;
  if (running) {
    const ok = await ask(
      language === "en" ? `“${g.name}” has ${running} running session(s). Delete the group and close its sessions?` : `El grupo «${g.name}» tiene ${running === 1 ? "1 sesión" : `${running} sesiones`} en ejecución. ¿Eliminar el grupo y cerrar sus sesiones?`,
      { title: t("Eliminar grupo"), kind: "warning", okLabel: t("Eliminar grupo"), cancelLabel: t("Cancelar") },
    );
    if (!ok) return;
  }
  for (const id of [...g.ids]) await closeSession(id, { confirm: false });
  const i = groups.indexOf(g);
  if (i >= 0) groups.splice(i, 1);
  renderGroups();
  saveState();
}

/** Reconstruye la estructura de la barra lateral (los elementos de pestaña se reutilizan). */
function renderGroups() {
  tabsEl.replaceChildren(root.listEl, ...groups.map((g) => g.el));
  for (const g of allLists()) {
    g.listEl.replaceChildren(...g.ids.map((id) => sessions.get(id).tabEl));
    updateGroup(g);
  }
}

// ───────────────────────── Pestañas ─────────────────────────

function subtitle(s) {
  if (s.starting) return t("Preparando carpeta…");
  if (s.paused) return t("Lista para iniciar");
  if (s.status === "saved") return t("Guardada · click para retomar");
  if (s.status === "exited") return s.code ? language === "en" ? `Finished · code ${s.code}` : `Finalizado · código ${s.code}` : t("Finalizado");
  if (s.attention) return t(WAIT_LABEL[s.wait]) ?? t("Esperando tu respuesta");
  const dir = basename(s.cwd);
  if (s.title) return dir ? `${dir} · ${s.title}` : s.title;
  return dir || agentLabel(s.agent);
}

const WAIT_LABEL = {
  done: "Terminó · te toca",
  permission: "Pide permiso",
  input: "Necesita tu respuesta",
  error: "Se detuvo por un error",
};
const STATUS_LABEL = { working: "Trabajando", exited: "Finalizado", saved: "Sin iniciar", waiting: "En reposo" };

function renderTab(s) {
  const tab = s.tabEl;
  tab.classList.toggle("active", s.id === activeId);
  // En vista dividida, la otra sesión visible también se marca.
  tab.classList.toggle("shown", s.id !== activeId && visibleIds().includes(s.id));
  if (s.pane) s.pane.querySelector(".pane-name").textContent = s.name;
  renderModel(s);
  tab.classList.toggle("attention", s.attention);
  // Pedidos de permiso y preguntas bloquean al agente: se destacan más.
  tab.classList.toggle("urgent", s.attention && ["permission", "input", "error"].includes(s.wait));
  tab.dataset.status = s.status;
  const info = describeWorkspace(s.workspace);
  tab.title = [s.name, agentLabel(s.agent), s.cwd, info].filter(Boolean).join("\n");
  for (const badge of [s.tabBranch, s.paneBranch]) {
    if (!badge) continue;
    badge.hidden = !s.workspace;
    badge.textContent = branchLabel(s.workspace);
    badge.title = info;
  }
  if (!s.renaming) tab.querySelector(".tab-name").textContent = s.name;
  tab.querySelector(".tab-sub").textContent = subtitle(s);
  tab.querySelector(".status").title = s.attention ? t("Esperando tu respuesta") : t(STATUS_LABEL[s.status]);
  updateGroup(groupOf(s));
  updateWaitingPill();
}

function updateWaitingPill() {
  const n = [...sessions.values()].filter((s) => s.attention && miniRank(s) !== null).length;
  waitingPill.hidden = n === 0;
  waitingPill.textContent = language === "en" ? `${n} waiting` : `${n} esperando`;
  if ($("#palette").open && attentionOpen) {
    if (n) palette.render();
    else $("#palette").close();
  }
  scheduleMiniSync();
  schedulePetSync();
}

function branchButton(s) {
  const badge = h("button", { type: "button", className: "branch-label", hidden: !s.workspace });
  badge.onclick = (e) => {
    e.stopPropagation();
    showWorkspace(s);
  };
  return badge;
}

function buildTab(s) {
  s.tabBranch = branchButton(s);
  const close = h("button", { className: "tab-close", title: t("Cerrar sesión"), textContent: "×" });
  close.addEventListener("click", (e) => { e.stopPropagation(); closeSession(s.id); });
  const name = h("span", { className: "tab-name" });
  name.addEventListener("dblclick", (e) => { e.stopPropagation(); startRename(s.id); });
  const tab = h("div", { className: "tab", role: "tab", tabIndex: 0 },
    logoEl(s.agent),
    h("div", { className: "tab-text" }, name, h("span", { className: "tab-sub" }), s.tabBranch),
    h("span", { className: "status" }),
    close,
  );
  tab.dataset.id = s.id;
  tab.addEventListener("click", () => { if (!suppressClick) select(s.id); });
  tab.addEventListener("auxclick", (e) => { if (e.button === 1) closeSession(s.id); });
  tab.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const here = groupOf(s);
    showMenu(e.clientX, e.clientY, [
      s.status === "saved" && !s.paused ? { label: t("Retomar"), action: () => select(s.id) } : null,
      s.status === "exited" && !s.ephemeral ? { label: t("Reiniciar sesión"), action: () => restartSession(s.id) } : null,
      view.length > 1 && view.includes(s.id)
        ? { label: t("Quitar de la vista"), action: () => removeFromView(s.id) }
        : activeId && !view.includes(s.id)
          ? { label: t("Abrir al lado"), action: () => placeSession(s.id, view.indexOf(activeId) + 1) }
          : null,
      !s.ephemeral ? { label: t("Duplicar sesión"), action: () => duplicate(s) } : null,
      { label: t("Renombrar"), hint: "F2", action: () => startRename(s.id) },
      s.workspace ? { label: t("Rama y worktree"), action: () => showWorkspace(s) } : null,
      { label: t("Abrir carpeta"), action: () => openFolder(s) },
      { header: t("Mover a") },
      ...groups.filter((g) => g !== here).map((g) => ({ label: g.name, color: g.color, action: () => moveTab(s, g) })),
      {
        label: t("Grupo nuevo…"),
        action: () => {
          const g = createGroup();
          moveTab(s, g);
          startGroupRename(g);
        },
      },
      here.root ? null : { label: t("Quitar del grupo"), action: () => moveTab(s, root) },
      { separator: true },
      { label: t("Cerrar sesión"), danger: true, action: () => closeSession(s.id) },
    ]);
  });
  enableDrag(tab, tab, "tab", (ev) => locateMainDrop(ev, s.id) ?? locateTabDrop(ev, tab), (target) => {
    if (target.main) dropInMain(s.id, target);
    else moveTab(s, target.group, target.beforeId);
  });
  return tab;
}

// ───────────────────────── Menú contextual ─────────────────────────

const menu = h("div", { className: "ctx-menu", hidden: true });
menu.setAttribute("role", "menu");
document.body.append(menu);

/**
 * Ítems admitidos: { label, hint?, color?, danger?, disabled?, action }, { header }, { note },
 * { separator } y { swatches: [colores], current, action(color) }. Los null se ignoran.
 */
function showMenu(x, y, items) {
  menu.replaceChildren(...items.filter(Boolean).map((it) => {
    if (it.separator) return h("div", { className: "menu-sep" });
    if (it.header) return h("div", { className: "menu-header", textContent: it.header });
    if (it.note) return h("div", { className: "menu-note", textContent: it.note });
    if (it.swatches) {
      const row = h("div", { className: "menu-swatches" });
      for (const color of it.swatches) {
        const swatch = h("button", { type: "button", className: "swatch", title: t("Color del grupo") });
        swatch.classList.toggle("on", color === it.current);
        swatch.style.background = color;
        swatch.addEventListener("click", () => { hideMenu(); it.action(color); });
        row.append(swatch);
      }
      return row;
    }
    const dot = it.color ? h("span", { className: "menu-dot" }) : null;
    if (dot) dot.style.background = it.color;
    const item = h("button", { type: "button", className: "menu-item" },
      dot,
      h("span", { className: "menu-label", textContent: it.label }),
      it.hint ? h("kbd", { textContent: it.hint }) : null,
    );
    item.classList.toggle("danger", !!it.danger);
    item.disabled = !!it.disabled;
    item.setAttribute("role", "menuitem");
    item.addEventListener("click", () => { hideMenu(); it.action(); });
    return item;
  }));
  menu.hidden = false;
  // Mantenerlo dentro de la ventana.
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - height - 4))}px`;
}

function hideMenu() {
  menu.hidden = true;
}

document.addEventListener("pointerdown", (e) => { if (!menu.contains(e.target)) hideMenu(); }, true);
window.addEventListener("blur", hideMenu);

// En las barras laterales no va el menú del navegador (Actualizar, Compartir,
// Inspeccionar…): solo los propios. En los campos de texto se deja, para copiar y pegar.
for (const bar of [sidebarEl, $("#files")]) {
  bar.addEventListener("contextmenu", (e) => {
    if (!e.target.closest("input")) e.preventDefault();
  });
}

function startRename(id) {
  const s = sessions.get(id);
  if (!s || s.renaming) return;
  if (sidebarCollapsed) setSidebarCollapsed(false);
  s.renaming = true;
  const nameEl = s.tabEl.querySelector(".tab-name");
  const input = h("input", { className: "tab-rename", value: s.name, maxLength: 60, spellcheck: false });
  nameEl.replaceChildren(input);
  input.focus();
  input.select();
  const finish = (commit) => {
    if (!s.renaming) return;
    s.renaming = false;
    const value = input.value.trim();
    if (commit && value) {
      s.name = value;
      s.autoName = false;
      s.draft = "";
    }
    renderTab(s);
    saveState();
    if (id === activeId) s.term?.focus();
  };
  bindInlineInput(input, finish);
}

// ───────────────────────── Vista en columnas ─────────────────────────
// El área principal muestra una o más sesiones lado a lado. `view` es la lista
// ordenada de columnas y `weights` su ancho relativo; `activeId` es la enfocada.

let splits = null;

function locatePanel(x, y) {
  if (mini || !view.length) return null;
  return panelTarget(splits ?? fromColumns(view, weights), panesEl.getBoundingClientRect(), x, y);
}

function dockSession(id, target) {
  if (!target || id === target.anchor || !view.includes(target.anchor)) return select(id);
  const session = sessions.get(id);
  if (!session.term) startSession(session, true);
  const root = splits ?? fromColumns(view, weights);
  if (target.axis) {
    splits = splitPanel(root, id, target);
  } else {
    // En el centro se intercambian dos paneles visibles o se sustituye el destino.
    splits = mapPanels(root, current => {
      if (current === target.anchor) return id;
      return current === id ? target.anchor : current;
    });
  }
  view.splice(0, view.length, ...measurePanels(splits).panels.keys());
  weights.splice(0, weights.length, ...view.map(() => 1));
  focusSession(id);
}
const view = [];
const weights = [];
const dividers = [];
const MIN_COLUMN_PX = 160;

/** Sesiones que se están viendo ahora, de izquierda a derecha. */
const visibleIds = () => view;
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** Posiciona paneles y divisores según `view` y `weights`. */
function layoutPanes() {
  const n = view.length;
  const measured = splits && !mini ? measurePanels(splits) : null;
  const total = sum(weights) || 1;
  const edges = [0]; // bordes de columna en %, n + 1 valores
  for (const w of weights) edges.push(edges[edges.length - 1] + (w / total) * 100);
  panesEl.classList.toggle("split", n > 1);
  for (const s of sessions.values()) {
    if (!s.pane) continue;
    const i = view.indexOf(s.id);
    s.pane.classList.toggle("active", i >= 0);
    if (i < 0) s.history?.hide();
    s.pane.classList.toggle("focused", s.id === activeId);
    if (i < 0) continue;
    s.pane.style.top = "";
    s.pane.style.bottom = "";
    if (measured) {
      const { left, top, width, height } = measured.panels.get(s.id);
      s.pane.style.left = `calc(${left}% + 6px)`;
      s.pane.style.right = `calc(${100 - left - width}% + 6px)`;
      s.pane.style.top = `calc(${top}% + 6px)`;
      s.pane.style.bottom = `calc(${100 - top - height}% + 6px)`;
      continue;
    }
    // Márgenes: los del borde del área en los extremos, medio espacio entre columnas.
    s.pane.style.left = `calc(${edges[i]}% + ${i === 0 ? 10 : 7}px)`;
    s.pane.style.right = `calc(${100 - edges[i + 1]}% + ${i === n - 1 ? 4 : 7}px)`;
  }
  while (dividers.length < n - 1) {
    const k = dividers.length;
    const el = h("div", { className: "split-divider", title: t("Arrastrá para repartir el espacio") });
    el.addEventListener("pointerdown", (e) => dragDivider(e, k, el));
    panesEl.append(el);
    dividers.push(el);
  }
  dividers.forEach((el, k) => {
    el.hidden = k >= n - 1;
    if (el.hidden) return;
    const handle = measured?.handles[k];
    const horizontal = handle?.node.axis === "y";
    el.classList.toggle("horizontal", horizontal);
    el.style.cssText = "";
    if (!handle) {
      el.style.left = `calc(${edges[k + 1]}% - 3px)`;
      return;
    }
    const { node, left, top, width, height } = handle;
    if (horizontal) {
      el.style.left = left + "%";
      el.style.width = width + "%";
      el.style.top = `calc(${top + height * node.ratio}% - 4px)`;
    } else {
      el.style.top = top + "%";
      el.style.height = height + "%";
      el.style.left = `calc(${left + width * node.ratio}% - 4px)`;
    }
  });
  requestAnimationFrame(fitVisible);
}

/** Arrastre del divisor entre las columnas k y k+1: reparte el ancho entre ambas. */
function dragDivider(e, k, el) {
  e.preventDefault();
  el.setPointerCapture(e.pointerId);
  el.classList.add("dragging-divider");
  const handle = splits && !mini ? measurePanels(splits).handles[k] : null;
  const move = (ev) => {
    const box = panesEl.getBoundingClientRect();
    if (handle) {
      const { node, left, top, width, height } = handle;
      const vertical = node.axis === "y";
      const start = vertical ? box.top + top * box.height / 100 : box.left + left * box.width / 100;
      const size = vertical ? height * box.height / 100 : width * box.width / 100;
      const min = Math.min(0.5, (vertical ? 90 : MIN_COLUMN_PX) / size);
      const ratio = ((vertical ? ev.clientY : ev.clientX) - start) / size;
      node.ratio = Math.max(min, Math.min(1 - min, ratio));
      layoutPanes();
      return;
    }
    const total = sum(weights);
    const pair = weights[k] + weights[k + 1];
    const min = Math.min(pair / 2, (MIN_COLUMN_PX / box.width) * total);
    const wanted = ((ev.clientX - box.left) / box.width) * total - sum(weights.slice(0, k));
    weights[k] = Math.min(pair - min, Math.max(min, wanted));
    weights[k + 1] = pair - weights[k];
    layoutPanes();
  };
  const end = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
    el.classList.remove("dragging-divider");
    saveState();
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

/** true mientras la ventana está cambiando de modo: no se ajustan las terminales. */
let holdFit = false;

function fitVisible() {
  if (holdFit) return;
  for (const id of view) {
    const s = sessions.get(id);
    if (!s?.term || !s.pane.clientWidth || !s.pane.clientHeight) continue;
    try { s.fit.fit(); } catch { /* pane todavía sin tamaño */ }
  }
}

/** Deja `id` como sesión enfocada y refresca todo lo que depende de eso. */
function focusSession(id) {
  const s = sessions.get(id);
  if (activeId !== id) closeFind();
  activeId = id;
  s.attention = false;
  const g = groupOf(s);
  if (g.collapsed && !restoring) g.collapsed = false;
  saveState();
  layoutPanes();
  for (const other of sessions.values()) renderTab(other);
  updateEmpty();
  s.tabEl.scrollIntoView({ block: "nearest" });
  requestAnimationFrame(() => s.term.focus());
  syncFiles();
}

/**
 * Activa una pestaña. Si era una sesión guardada, la lanza retomando su conversación.
 * Si ya está en pantalla la enfoca; si no, ocupa el lugar de la columna enfocada.
 */
function select(id) {
  const s = sessions.get(id);
  if (!s) return;
  if (!s.term) startSession(s, true);
  if (!view.includes(id)) {
    const i = view.indexOf(activeId);
    if (i >= 0) {
      if (splits && !mini) splits = mapPanels(splits, current => current === view[i] ? id : current);
      view[i] = id;
    } else {
      view.splice(0, view.length, id);
      weights.splice(0, weights.length, 1);
    }
  }
  focusSession(id);
}

/**
 * Coloca una sesión como columna en la posición `index` (o en lugar de la que
 * está ahí, con `replace`). Si ya estaba en pantalla, la mueve.
 */
function placeSession(id, index, replace = false) {
  const s = sessions.get(id);
  if (!s) return;
  if (!s.term) startSession(s, true);
  if (splits && !mini) {
    const anchor = view[replace ? index : Math.max(0, index - 1)];
    return dockSession(id, { anchor, axis: replace ? null : "x", before: index === 0 });
  }
  const target = replace ? view[index] : null;
  if (replace && (target == null || target === id)) return select(id);
  const current = view.indexOf(id);
  if (current >= 0) {
    view.splice(current, 1);
    weights.splice(current, 1);
    if (current < index) index--;
  }
  if (replace) {
    view[view.indexOf(target)] = id;
  } else {
    // La columna nueva entra con el ancho promedio de las que ya hay.
    const average = weights.length ? sum(weights) / weights.length : 1;
    view.splice(index, 0, id);
    weights.splice(index, 0, average);
  }
  focusSession(id);
}

/** Saca una sesión de la pantalla (sigue corriendo en su pestaña). */
function removeFromView(id) {
  const i = view.indexOf(id);
  if (i < 0) return;
  if (splits && !mini) splits = mapPanels(splits, current => current === id ? null : current);
  view.splice(i, 1);
  weights.splice(i, 1);
  if (activeId === id) {
    closeFind();
    activeId = view[Math.min(i, view.length - 1)] ?? null;
  }
  saveState();
  layoutPanes();
  for (const other of sessions.values()) renderTab(other);
  updateEmpty();
  sessions.get(activeId)?.term?.focus();
  syncFiles();
}

/**
 * Destino al arrastrar una sesión sobre el área principal: a la izquierda o a la
 * derecha de una columna, o en su lugar. Devuelve null fuera del área.
 */
function locateMainDrop(ev, id) {
  const area = panesEl.getBoundingClientRect();
  const { clientX: x, clientY: y } = ev;
  if (x < area.left || x > area.right || y < area.top || y > area.bottom) return null;
  if (!view.length) {
    return {
      target: { main: true, index: 0, replace: false },
      box: { left: area.left + 8, top: area.top + 8, width: area.width - 16, height: area.height - 16 },
      label: t("Abrir acá"),
    };
  }
  const placement = locatePanel(x, y);
  if (!placement) return null;
  const label = placement.anchor === id ? t("Dejar donde está") :
    placement.label ?? (view.includes(id) ? t("Intercambiar paneles") : t("Reemplazar panel"));
  return { target: { main: true, placement }, box: placement.box, label };
}

function dropInMain(id, target) {
  if (target.placement) return dockSession(id, target.placement);
  if (!target.noop) placeSession(id, target.index, target.replace);
}

// ───────────────────── Soltar archivos del Explorador ─────────────────────
// Tauri intercepta el arrastre nativo de archivos (el webview no recibe eventos
// `drop` de HTML5) y lo entrega por este evento, con las rutas reales en disco.
// Igual que en una terminal: la ruta se pega en el prompt de la sesión.

/** Sesión en ejecución cuyo panel está bajo el punto (coordenadas CSS), o null. */
function sessionAt(x, y) {
  for (const id of view) {
    const s = sessions.get(id);
    if (!s?.pane || !isRunning(s)) continue;
    const r = s.pane.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return s;
  }
  return null;
}

/** Rutas con espacios u otros caracteres especiales van entre comillas. */
const quotePath = (p) => (/^[\w.:\\/~-]+$/.test(p) ? p : `"${p}"`);

/** Pega rutas en el prompt de una sesión, como si se hubieran soltado en su terminal. */
function pastePaths(s, paths) {
  if (!s?.term || !isRunning(s) || !paths.length) return;
  if (activeId !== s.id) select(s.id);
  // `paste` respeta el modo de pegado del CLI (bracketed paste).
  s.term.paste(paths.map(quotePath).join(" ") + " ");
  s.term.focus();
}

/**
 * Destino en la barra lateral para abrir una sesión nueva en la carpeta soltada:
 * el grupo bajo el puntero (o sin grupo), con el rectángulo a resaltar. Null fuera de ella.
 */
function sidebarDropTarget(x, y) {
  const r = sidebarEl.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const under = document.elementFromPoint(x, y);
  const group = groups.find((g) => g.el.contains(under)) ?? null;
  return { group, rect: (group?.el ?? sidebarEl).getBoundingClientRect() };
}

/** Abre el diálogo de nueva sesión con la carpeta de lo soltado (o la que contiene al archivo). */
async function newSessionFromDrop(paths, group) {
  for (const p of paths) {
    const dir = await invoke("folder_of", { path: p }).catch(() => null);
    if (!dir) continue;
    // El nombre de la carpeta como nombre sugerido; la raíz de una unidad ("C:") no tiene.
    const name = basename(dir);
    return openDialog(undefined, dir, group?.id, name.endsWith(":") ? "" : name);
  }
}

// Solo "enter" y "drop" incluyen rutas. Resolver una vez por arrastre y
// descartar respuestas tardías si el cursor ya salió o cambió de destino.
let nativeDrag = null;
function clearNativeDrop() {
  dropBox.hidden = true;
  markFilesDrop(null);
}

function showNativeDrop(drag) {
  const { x, y, directory } = drag;
  const folder = filesDropTarget(x, y);
  const side = folder ? null : sidebarDropTarget(x, y);
  const placement = directory && locatePanel(x, y);
  const session = sessionAt(x, y);
  markFilesDrop(folder?.el ?? null);
  const box = side?.rect ?? placement?.box ?? session?.pane.getBoundingClientRect();
  dropBox.hidden = !box || !!folder;
  if (dropBox.hidden) return;
  Object.assign(dropBox.style, { left: `${box.left}px`, top: `${box.top}px`,
    width: `${box.width}px`, height: `${box.height}px` });
  if (side) {
    dropBox.dataset.label = side.group && !sidebarCollapsed ? language === "en" ? `New session in “${side.group.name}”` : `Nueva sesión en «${side.group.name}»` : t("Nueva sesión");
  } else if (placement) {
    dropBox.dataset.label = placement.axis ? t("Nueva sesión") + " · " + placement.label
      : t("Pegar ruta · Acercá al borde para dividir");
  } else {
    dropBox.dataset.label = language === "en" ? `Drop into “${session.name}”` : `Soltar en «${session.name}»`;
  }
}

async function droppedDirectory(paths) {
  if (paths.length !== 1) return null;
  const path = paths[0];
  const dir = await invoke("folder_of", { path }).catch(() => null);
  return dir === path ? dir : null;
}

getCurrentWebview().onDragDropEvent(async ({ payload }) => {
  if (payload.type === "leave" || document.querySelector("dialog[open]")) {
    nativeDrag = null;
    clearNativeDrop();
    return;
  }
  // Wry en macOS informa puntos de AppKit. En Windows informa píxeles físicos.
  const scale = IS_MAC ? 1 : devicePixelRatio;
  const x = payload.position.x / scale;
  const y = payload.position.y / scale;
  if (payload.type === "drop") {
    const drag = nativeDrag;
    nativeDrag = null;
    clearNativeDrop();
    const folder = filesDropTarget(x, y);
    if (folder) return copyIntoTree(payload.paths, folder.dir);
    const side = sidebarDropTarget(x, y);
    if (side) return newSessionFromDrop(payload.paths, side.group);
    const session = sessionAt(x, y);
    const placement = locatePanel(x, y);
    if (placement?.axis && payload.paths.length === 1) {
      const path = payload.paths[0];
      const dir = await (drag?.path === path ? drag.check : droppedDirectory(payload.paths));
      if (dir) {
        if (!dialog.open) openDialog(undefined, dir, undefined, basename(dir), placement);
        return;
      }
    }
    pastePaths(session, payload.paths);
    return;
  }
  if (payload.type === "enter") {
    clearNativeDrop();
    const drag = { x, y, path: payload.paths.length === 1 ? payload.paths[0] : null };
    nativeDrag = drag;
    drag.check = !mini ? droppedDirectory(payload.paths) : Promise.resolve(null);
    drag.directory = await drag.check;
    if (nativeDrag !== drag) return;
  }
  if (nativeDrag) {
    if (payload.type === "over") Object.assign(nativeDrag, { x, y });
    if (nativeDrag.directory !== undefined) showNativeDrop(nativeDrag);
  }
}).catch(() => {});

// ───────────────────── Panel de archivos ─────────────────────
// Árbol de la carpeta de la sesión enfocada, al estilo de un IDE pero sin editor:
// los archivos se abren con el programa que el sistema tenga asociado.
//  - Arrastrar un archivo del árbol a una terminal pega su ruta en el prompt.
//  - Soltar archivos del explorador del sistema sobre el árbol los copia ahí.

const filesEl = $("#files");
const fileTreeEl = $("#file-tree");
const filesTitle = $("#files-title");
const filesError = $("#files-error");
const filesToggle = $("#files-toggle");
// Abierto por defecto; queda cerrado solo si alguna vez lo cerraste (se guarda "").
let filesOpen = store.get("files", "open") === "open";
/** Carpeta raíz que muestra el panel (la de la sesión enfocada), o null. */
let filesRoot = null;
/** Estado del árbol por carpeta raíz: { expanded: Set<ruta>, cache: Map<ruta, entradas | {error}>, selected }. */
const trees = new Map();
/** Fila de "nombre nuevo" abierta: { dir, isDir } o null. */
let pendingNew = null;

const FILE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3H6v18h12V8z" /><path d="M13 3v5h5" /></svg>';
const parentDir = (p) => p.replace(/[\\/][^\\/]+[\\/]?$/, "");

function treeFor(root) {
  if (!trees.has(root)) trees.set(root, { expanded: new Set(), cache: new Map(), selected: null });
  return trees.get(root);
}

function setFilesOpen(open) {
  filesOpen = open;
  document.documentElement.classList.toggle("files-open", open);
  filesToggle.classList.toggle("on", open);
  filesToggle.setAttribute("aria-pressed", String(open));
  store.set("files", open ? "open" : "");
  syncFiles();
}

async function loadDir(tree, dir) {
  try {
    tree.cache.set(dir, await invoke("list_dir", { path: dir }));
  } catch (err) {
    tree.cache.set(dir, { error: String(err) });
  }
}

/** Apunta el panel a la carpeta de la sesión enfocada. Se llama cada vez que cambia el foco. */
async function syncFiles() {
  renderUsage();
  const current = sessions.get(activeId);
  const root = filesOpen && !current?.starting ? current?.cwd || null : null;
  if (root && root === filesRoot) return;
  filesRoot = root;
  pendingNew = null;
  renderFiles();
  if (root) await refreshFiles();
}

/** Vuelve a leer la raíz y las carpetas expandidas (el agente crea y borra archivos). */
async function refreshFiles() {
  // Con la fila de nombre abierta no se redibuja: se perdería lo que se está escribiendo.
  if (!filesRoot || pendingNew) return;
  const root = filesRoot;
  const tree = treeFor(root);
  await Promise.all([root, ...tree.expanded].map((dir) => loadDir(tree, dir)));
  // Carpetas expandidas que ya no existen.
  for (const dir of [...tree.expanded]) {
    if (tree.cache.get(dir)?.error) {
      tree.expanded.delete(dir);
      tree.cache.delete(dir);
    }
  }
  if (filesRoot === root && !pendingNew) renderFiles();
}

let filesErrorTimer = 0;
function flashFilesError(message) {
  filesError.textContent = message;
  filesError.hidden = false;
  clearTimeout(filesErrorTimer);
  filesErrorTimer = setTimeout(() => { filesError.hidden = true; }, 5000);
}

function renderFiles() {
  filesTitle.textContent = filesRoot ? basename(filesRoot) || filesRoot : t("Archivos");
  filesTitle.title = filesRoot ?? "";
  for (const id of ["#files-new-file", "#files-new-dir", "#files-refresh"]) $(id).disabled = !filesRoot;
  const empty = $("#files-empty");
  empty.hidden = !!filesRoot;
  fileTreeEl.hidden = !filesRoot;
  if (!filesRoot) {
    fileTreeEl.replaceChildren();
    empty.querySelector("p").textContent = sessions.get(activeId)?.starting
      ? t("Preparando carpeta…")
      : t("No hay una sesión activa. Abrí o seleccioná una sesión para ver sus archivos.");
    return;
  }
  const rows = [];
  appendDir(rows, treeFor(filesRoot), filesRoot, 0);
  fileTreeEl.replaceChildren(...rows);
  fileTreeEl.querySelector(".file-new input")?.focus();
}

const indent = (el, depth) => { el.style.paddingLeft = `${8 + depth * 14}px`; return el; };

function appendDir(rows, tree, dir, depth) {
  const naming = pendingNew?.dir === dir;
  if (naming) rows.push(newEntryRow(depth));
  const entries = tree.cache.get(dir);
  if (!entries) {
    rows.push(indent(h("p", { className: "file-note", textContent: "Cargando…" }), depth));
  } else if (entries.error) {
    rows.push(indent(h("p", { className: "file-note", textContent: entries.error }), depth));
  } else if (!entries.length && !naming) {
    rows.push(indent(h("p", { className: "file-note", textContent: t("Carpeta vacía") }), depth));
  } else {
    for (const entry of entries) {
      rows.push(fileRow(tree, entry, depth));
      if (entry.isDir && tree.expanded.has(entry.path)) appendDir(rows, tree, entry.path, depth + 1);
    }
  }
}

function fileRow(tree, entry, depth) {
  const icon = h("span", { className: "file-icon" });
  icon.innerHTML = entry.isDir ? FOLDER_ICON : FILE_ICON;
  const row = indent(h("div", { className: "file-row", title: entry.path },
    h("span", { className: "file-chev", textContent: entry.isDir ? "›" : "" }),
    icon,
    h("span", { className: "file-name", textContent: entry.name }),
  ), depth);
  row.setAttribute("role", "treeitem");
  row.dataset.path = entry.path;
  if (entry.isDir) row.dataset.dir = "1";
  row.classList.toggle("dir", entry.isDir);
  row.classList.toggle("open", entry.isDir && tree.expanded.has(entry.path));
  row.classList.toggle("ignored", entry.ignored);
  row.classList.toggle("selected", tree.selected?.path === entry.path);

  row.addEventListener("click", () => {
    if (suppressClick) return;
    tree.selected = { path: entry.path, isDir: entry.isDir };
    if (entry.isDir) toggleDir(tree, entry.path);
    else renderFiles();
  });
  row.addEventListener("dblclick", () => { if (!entry.isDir) openFile(entry.path); });
  row.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    tree.selected = { path: entry.path, isDir: entry.isDir };
    renderFiles();
    const target = sessions.get(activeId);
    const dir = entry.isDir ? entry.path : parentDir(entry.path);
    showMenu(e.clientX, e.clientY, [
      entry.isDir ? null : { label: t("Abrir"), action: () => openFile(entry.path) },
      target && isRunning(target)
        ? { label: language === "en" ? `Paste path into “${target.name}”` : `Pegar ruta en «${target.name}»`, action: () => pastePaths(target, [entry.path]) }
        : null,
      { label: t("Copiar ruta"), action: () => navigator.clipboard.writeText(entry.path).catch(() => {}) },
      { separator: true },
      { label: t("Nuevo archivo…"), action: () => startNewEntry(false, dir) },
      { label: t("Nueva carpeta…"), action: () => startNewEntry(true, dir) },
      { separator: true },
      { label: t("Mostrar carpeta en el explorador"), action: () => invoke("open_folder", { path: dir }).catch((err) => flashFilesError(String(err))) },
    ]);
  });
  // Arrastrar a una terminal: pega la ruta en su prompt.
  enableDrag(row, row, "file", locateFileDrop, (target) => pastePaths(target.session, [entry.path]));
  return row;
}

async function toggleDir(tree, dir) {
  if (tree.expanded.has(dir)) {
    tree.expanded.delete(dir);
    renderFiles();
    return;
  }
  tree.expanded.add(dir);
  renderFiles();
  await loadDir(tree, dir);
  if (treeFor(filesRoot ?? "") === tree) renderFiles();
}

function openFile(path) {
  invoke("open_path", { path }).catch((err) => flashFilesError(String(err)));
}

/** Destino al arrastrar un archivo del árbol: la terminal de una sesión en pantalla. */
function locateFileDrop(ev) {
  const s = sessionAt(ev.clientX, ev.clientY);
  if (!s) return null;
  const r = s.pane.getBoundingClientRect();
  return {
    target: { session: s },
    box: { left: r.left, top: r.top, width: r.width, height: r.height },
    label: language === "en" ? `Paste path into “${s.name}”` : `Pegar ruta en «${s.name}»`,
  };
}

/**
 * Abre la fila para nombrar un archivo o carpeta nuevos. Sin `dir`, va en la carpeta
 * seleccionada (o en la del archivo seleccionado, o en la raíz).
 */
async function startNewEntry(isDir, dir) {
  if (!filesRoot) return;
  const tree = treeFor(filesRoot);
  const sel = tree.selected;
  dir ??= sel ? (sel.isDir ? sel.path : parentDir(sel.path)) : filesRoot;
  if (dir !== filesRoot) tree.expanded.add(dir);
  if (!tree.cache.has(dir)) await loadDir(tree, dir);
  pendingNew = { dir, isDir };
  renderFiles();
}

function newEntryRow(depth) {
  const { dir, isDir } = pendingNew;
  const icon = h("span", { className: "file-icon" });
  icon.innerHTML = isDir ? FOLDER_ICON : FILE_ICON;
  const input = h("input", {
    className: "tab-rename", spellcheck: false, maxLength: 120,
    placeholder: t(isDir ? "Nombre de la carpeta" : "nombre.md"),
  });
  let done = false;
  const finish = async (commit) => {
    if (done) return;
    done = true;
    pendingNew = null;
    const name = input.value.trim();
    if (commit && name) {
      try {
        const path = await invoke("create_entry", { dir, name, isDir });
        const tree = treeFor(filesRoot);
        tree.selected = { path, isDir };
        if (isDir) tree.expanded.add(path);
        else openFile(path);
      } catch (err) {
        flashFilesError(String(err));
      }
    }
    await refreshFiles();
    renderFiles();
  };
  bindInlineInput(input, finish);
  return indent(h("div", { className: "file-row file-new" }, h("span", { className: "file-chev" }), icon, input), depth);
}

/** Carpeta del árbol bajo el punto (para soltar archivos del sistema), o null fuera del panel. */
function filesDropTarget(x, y) {
  if (!filesOpen || !filesRoot) return null;
  const r = filesEl.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const row = document.elementFromPoint(x, y)?.closest?.(".file-row[data-path]");
  if (!row) return { dir: filesRoot, el: filesEl };
  if (row.dataset.dir) return { dir: row.dataset.path, el: row };
  // Sobre un archivo: el destino es la carpeta que lo contiene.
  const dir = parentDir(row.dataset.path);
  const parentRow = [...fileTreeEl.querySelectorAll(".file-row.dir")].find((el) => el.dataset.path === dir);
  return { dir, el: parentRow ?? filesEl };
}

function markFilesDrop(el) {
  for (const old of document.querySelectorAll(".drop-target")) if (old !== el) old.classList.remove("drop-target");
  el?.classList.add("drop-target");
}

/** Copia al árbol los archivos soltados desde el explorador del sistema. */
async function copyIntoTree(paths, dir) {
  const tree = treeFor(filesRoot);
  try {
    const created = await invoke("copy_into", { sources: paths, destDir: dir });
    if (dir !== filesRoot) tree.expanded.add(dir);
    if (created.length) tree.selected = { path: created[0], isDir: false };
  } catch (err) {
    flashFilesError(String(err));
  }
  await refreshFiles();
}

filesToggle.addEventListener("click", () => setFilesOpen(!filesOpen));
$("#files-close").addEventListener("click", () => setFilesOpen(false));
$("#files-new-file").addEventListener("click", () => startNewEntry(false));
$("#files-new-dir").addEventListener("click", () => startNewEntry(true));
$("#files-refresh").addEventListener("click", refreshFiles);
// Click en el fondo del panel: quitar la selección (lo nuevo va a la raíz).
fileTreeEl.addEventListener("click", (e) => {
  if (e.target !== fileTreeEl || !filesRoot) return;
  treeFor(filesRoot).selected = null;
  renderFiles();
});
// Al volver a la app, el árbol puede haber cambiado por fuera.
window.addEventListener("focus", refreshFiles);

function cycle(delta) {
  const ids = flatIds();
  if (ids.length < 2) return;
  const i = ids.indexOf(activeId);
  select(ids[(i + delta + ids.length) % ids.length]);
}

function updateEmpty() {
  emptyEl.hidden = activeId !== null;
  const saved = [...sessions.values()].filter((s) => s.status === "saved").length;
  $("#empty-title").textContent = saved
    ? (saved === 1 ? t("1 sesión guardada") : language === "en" ? `${saved} saved sessions` : `${saved} sesiones guardadas`)
    : sessions.size ? t("Ninguna sesión seleccionada") : t("Sin sesiones abiertas");
  $("#empty-text").textContent = saved
    ? t("Elegí una en la barra lateral para retomarla, o abrí una nueva.")
    : t("Elegí un agente para empezar.");
  $("#resume-all").hidden = saved === 0;
}

// ───────────────────────── Sesiones ─────────────────────────

/** Crea la pestaña. Con `start: false` queda guardada (sin proceso) hasta que se la elija. */
function addSession(def, { start = true, group = root, placement = null } = {}) {
  const s = {
    id: crypto.randomUUID(),
    agent: def.agent,
    cwd: def.cwd || homeDir,
    workspace: def.workspace ?? null,
    args: def.args || "",
    // Identificador de conversación para poder retomarla (lo usa Claude Code).
    resumeId: def.resumeId || crypto.randomUUID(),
    name: def.name || agentLabel(def.agent),
    autoName: def.autoName ?? (!def.name && !["shell", "cmd"].includes(def.agent)),
    title: "", status: "saved", attention: false, renaming: false, code: null,
    // hooked: llegan hooks de Claude Code; wait: por qué espera (ver raiseAttention).
    // waitDetail / waitAt: detalle y momento del último aviso (ver raiseAttention).
    hooked: false, wait: null, waitDetail: "", waitAt: 0, pendingPermission: null,
    usage: null,
    // model: el que informa Claude; modelChoice: alias elegido en el combo (se guarda).
    model: "", modelChoice: def.modelChoice || "", modelSwitching: false, prompt: emptyPrompt(), modelChips: [],
    // ephemeral: pestaña de un solo uso, que no se guarda (p. ej. la de `claude update`).
    ephemeral: !!def.update,
    update: def.update,
    term: null, fit: null, pane: null, resumed: false, startedAt: 0,
  };
  s.tabEl = buildTab(s);
  sessions.set(s.id, s);
  group.ids.push(s.id);
  renderGroups();
  renderTab(s);
  if (start) {
    startSession(s, false);
    if (placement?.axis && !mini) dockSession(s.id, placement);
    else select(s.id);
  }
  updateEmpty();
  saveState();
  return s;
}

/** Argumentos de lanzamiento, agregando los de reanudación propios de cada CLI. */
function launchArgs(s, resume) {
  const own = s.args;
  if (s.agent === "codex") return codexArgs(own);
  // Si el usuario ya eligió cómo retomar, no interferir.
  if (/(^|\s)(-c|-r|--continue|--resume|--session-id|--conversation)(\s|=|$)/.test(own)) return own;
  if (s.agent === "claude") {
    // El modelo elegido en el combo, salvo que los argumentos propios ya fijen uno.
    const model = s.modelChoice && !/(^|\s)--model(\s|=|$)/.test(own) ? ` --model ${s.modelChoice}` : "";
    return `${own}${model} ${resume ? "--resume" : "--session-id"} ${s.resumeId}`.trim();
  }
  if (s.agent === "antigravity" && resume) return `${own} --continue`.trim();
  return own;
}

// Mantener el orden de apertura de pestañas aun cuando Tauri ejecute
// las operaciones Git en hilos de trabajo distintos.
let launchQueue = Promise.resolve();

function launch(s, resume) {
  s.resumed = resume;
  s.status = "working";
  s.code = null;
  s.prompt = emptyPrompt();
  s.usage = null;
  s.starting = true;
  renderTab(s);
  renderUsage();
  s.ready = launchQueue.then(async () => {
    try {
      s.startedAt = Date.now();
      const result = await invoke("create_session", {
        id: s.id, agent: s.agent, args: launchArgs(s, resume) || null,
        cwd: s.cwd || null, savedWorkspace: s.workspace, cols: s.term.cols, rows: s.term.rows,
      });
      s.workspace = result.workspace;
      if (s.workspace) {
        s.cwd = s.workspace.cwd;
        const warning = rememberWorktree(s.workspace);
        if (warning) s.term.writeln(warning);
        for (const button of s.pane.querySelectorAll(".pane-head-folder, .pane-folder")) {
          if (button.dataset.action === "open-folder") button.title = t("Abrir carpeta") + "\n" + s.cwd;
        }
      }
      if (result.error) throw result.error;
    } catch (err) {
      const message = String(err).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
      s.term.writeln("\x1b[31m" + message + "\x1b[0m");
      s.status = "exited";
    } finally {
      s.starting = false;
      renderTab(s);
      saveState();
      if (s.id === activeId) syncFiles();
      requestAnimationFrame(fitVisible);
    }
  });
  launchQueue = s.ready.catch(console.error);
}

const MINI_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><rect x="12" y="12" width="7" height="6" rx="1" /></svg>';
const MINI_TITLE = "Modo mini: ventana chica siempre visible con esta sesión (Ctrl+Shift+M)";
const FOLDER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>';

/** Abre en el explorador de archivos la carpeta donde corre la sesión. */
function openFolder(s) {
  invoke("open_folder", { path: s.cwd }).catch((err) => {
    s.term?.writeln(`\r\n\x1b[31m${String(err)}\x1b[0m`);
  });
}

/** Crea la terminal de la sesión y lanza su proceso. */
function startSession(s, resume) {
  const { id } = s;
  // Encabezado del panel: solo se ve en vista dividida.
  const closeBtn = h("button", { className: "pane-close", title: t("Quitar de la vista (la sesión sigue abierta)"), textContent: "×" });
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    removeFromView(id);
  });
  const host = h("div", { className: "pane-term" });
  // Botón flotante: abre la carpeta de la sesión en el Explorador.
  const folderBtn = h("button", { className: "pane-folder", title: `${t("Abrir carpeta")}\n${s.cwd}` });
  folderBtn.setAttribute("aria-label", t("Abrir carpeta de la sesión"));
  folderBtn.innerHTML = FOLDER_ICON;
  folderBtn.addEventListener("click", () => {
    openFolder(s);
    s.term.focus();
  });
  // Al lado: modo mini con esta sesión.
  const miniBtn = h("button", { className: "pane-folder", title: t(MINI_TITLE) });
  miniBtn.setAttribute("aria-label", t("Modo mini con esta sesión"));
  miniBtn.innerHTML = MINI_ICON;
  miniBtn.addEventListener("click", () => toggleMini(id));
  host.append(h("div", { className: "pane-actions" }, modelChipEl(s, "model-chip"), miniBtn, folderBtn));
  // Con varias columnas los botones viven en el encabezado, para no tapar la terminal.
  const headFolder = h("button", { className: "pane-close pane-head-folder", title: folderBtn.title });
  headFolder.innerHTML = FOLDER_ICON;
  headFolder.dataset.action = folderBtn.dataset.action = "open-folder";
  headFolder.addEventListener("click", (e) => {
    e.stopPropagation();
    openFolder(s);
  });
  const headMini = h("button", { className: "pane-close pane-head-folder", title: t(MINI_TITLE) });
  headMini.innerHTML = MINI_ICON;
  headMini.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleMini(id);
  });
  const head = h("header", { className: "pane-head", title: t("Arrastrá para mover esta columna") },
    logoEl(s.agent), h("span", { className: "pane-name", textContent: s.name }),
    modelChipEl(s, "model-chip in-head"), headMini, headFolder, closeBtn);
  s.paneBranch = branchButton(s);
  s.pane = h("div", { className: "pane" }, head, s.paneBranch, host);
  // Un click en cualquier parte del panel lo convierte en la columna enfocada.
  s.pane.addEventListener("pointerdown", () => { if (activeId !== id) select(id); }, true);
  // El encabezado se puede arrastrar para reubicar la columna.
  enableDrag(head, s.pane, "pane", (ev) => locateMainDrop(ev, id), (target) => dropInMain(id, target));
  panesEl.append(s.pane);

  const term = new Terminal({
    fontFamily: TERM_FONT,
    fontSize: termFontSize(),
    cursorBlink: true,
    scrollback: 10000,
    allowProposedApi: true,
    // ConPTY moderno (Windows 11): xterm delega el reflow de líneas en él.
    ...(IS_WINDOWS ? { windowsPty: { backend: "conpty", buildNumber: 22000 } } : {}),
    theme: { ...terminalTheme },
    // Hipervínculos OSC 8: por defecto xterm usa confirm() + window.open(), que
    // en Tauri no abre nada. Se confirma con un diálogo propio.
    linkHandler: { activate: (_e, uri) => confirmOpenLink(uri), allowNonHttpProtocols: true },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);
  // WebGL dibuja bloques y líneas de caja pixel a pixel; si el contexto se pierde
  // (hay un límite por página), xterm vuelve solo al renderer DOM.
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch { /* sin WebGL: renderer DOM */ }
  s.term = term;
  s.fit = fit;
  if (!s.ephemeral) s.history = createPromptHistory(s, host, palette);
  // El pane oculto igual tiene tamaño (visibility), así que se puede medir ya.
  try { fit.fit(); } catch { /* se ajusta al activarse */ }

  const send = async (data) => {
    if (s.starting) await s.ready;
    if (isRunning(s) && sessions.has(id)) invoke("write_session", { id, data }).catch(() => {});
  };
  // Lo que tecleás pasa por acá: en Claude se sigue para saber si el prompt está vacío.
  const input = (data) => {
    if (isRunning(s) && data === "\r" && !s.pendingPermission && !["permission", "input"].includes(s.wait)) {
      s.history?.submit();
    }
    if (isRunning(s) && trackTitle(s, data)) {
      renderTab(s);
      saveState();
    }
    if (s.agent === "claude") {
      trackPrompt(s, data);
      renderModel(s);
    }
    send(data);
  };
  term.onData(input);
  if (s.agent === "codex") {
    // Leer después de que xterm haya aplicado las secuencias de control.
    // Agrupar redibujados del spinner y no reconstruir el panel en cada tecla.
    let pending = false;
    term.onWriteParsed(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        if (!sessions.has(id) || !isRunning(s) || s.term !== term) return;
        const report = codexUsage(term);
        if (JSON.stringify(report) === JSON.stringify(s.usage)) return;
        s.usage = report;
        if (id === activeId) renderUsage();
      }, 150);
    });
  }
  term.onResize(({ cols, rows }) => invoke("resize_session", { id, cols, rows }).catch(() => {}));
  term.attachCustomKeyEventHandler((e) => {
    const key = e.key.toLowerCase();
    // Shift+Enter → salto de línea (ESC + CR), como en la terminal de VS Code.
    if (e.key === "Enter" && e.shiftKey) {
      if (e.type === "keydown") input("\x1b\r");
      return false;
    }
    if (e.type !== "keydown") return true;
    if (e.ctrlKey && key === "c" && (e.shiftKey || term.hasSelection())) {
      navigator.clipboard.writeText(term.getSelection()).catch(() => {});
      term.clearSelection();
      return false;
    }
    // Ctrl+V: dejar que el navegador dispare `paste`; xterm lo toma de ahí.
    if (e.ctrlKey && key === "v") return false;
    // Atajos globales de la app.
    if (e.ctrlKey && e.key === "Tab") return false;
    if (e.ctrlKey && e.shiftKey && ["t", "b", "e", "m"].includes(key)) return false;
    if (e.key === "F2") return false;
    return true;
  });

  renderTab(s);
  if (s.paused) {
    const run = h("button", { className: "btn resume-panel", textContent: t("Iniciar sesión") });
    run.onclick = () => {
      run.remove();
      s.paused = false;
      if (s.agent === "claude") newConversation(s);
      launch(s, false);
      renderTab(s);
      updateEmpty();
      saveState();
      term.focus();
    };
    host.append(run);
  } else {
    launch(s, resume);
  }
}

function newConversation(s) {
  s.history?.reset();
  s.resumeId = crypto.randomUUID();
  s.hooked = false;
}

/** Vuelve a lanzar una sesión finalizada en la misma pestaña, con conversación nueva. */
function restartSession(id) {
  const s = sessions.get(id);
  if (!s || s.status !== "exited") return;
  newConversation(s);
  s.term.reset();
  launch(s, false);
  saveState();
  select(id);
}

/* ───────── Modelo de Claude: chip junto a los botones del panel ───────── */
// El chip muestra el modelo que informa Claude (hooks) y permite cambiarlo con
// `/model`. Eso se escribe en la terminal como si lo tipearas, así que solo se
// permite cuando el prompt está vacío y no hay ningún diálogo ni menú abierto.

/** Alias que entiende `claude --model` y `/model`; siempre apuntan a la última versión. */
const CLAUDE_MODELS = [
  { alias: "opus", label: "Opus" },
  { alias: "sonnet", label: "Sonnet" },
  { alias: "haiku", label: "Haiku" },
  { alias: "fable", label: "Fable" },
];
const capitalize = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/**
 * Última versión conocida de cada alias, para mostrar "Fable 5.2" y no solo "Fable".
 * Arranca con las vigentes y se actualiza sola cuando Claude informa una más nueva.
 */
const modelVersions = { opus: "5.5", sonnet: "5.5", haiku: "5.5", fable: "5.2" };
try { Object.assign(modelVersions, JSON.parse(store.get("modelVersions", "{}"))); } catch { /* se ignora */ }

const newerVersion = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return (x[0] - y[0] || (x[1] ?? 0) - (y[1] ?? 0)) > 0;
};

/** Registra la versión de un nombre como "Fable 5.2" si es más nueva que la conocida. */
function learnVersion(name) {
  const m = name.match(/^([a-z]+) (\d+(?:\.\d+)?)\b/i);
  const family = m ? m[1].toLowerCase() : "";
  if (!CLAUDE_MODELS.some((c) => c.alias === family)) return;
  if (modelVersions[family] && !newerVersion(m[2], modelVersions[family])) return;
  modelVersions[family] = m[2];
  store.set("modelVersions", JSON.stringify(modelVersions));
}

/** "claude-opus-5-5" → "Opus 5.5"; "claude-3-5-haiku-20241022" → "Haiku 3.5"; "fable" → "Fable 5.2". */
function modelName(id) {
  const alias = CLAUDE_MODELS.find((m) => m.alias === id);
  if (alias) return modelVersions[alias.alias] ? `${alias.label} ${modelVersions[alias.alias]}` : alias.label;
  let m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?=-\d{8}|\[|$)/i);
  if (m) return `${capitalize(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
  m = id.match(/^claude-(\d+)(?:-(\d))?-([a-z]+)/i);
  if (m) return `${capitalize(m[3])} ${m[1]}${m[2] ? `.${m[2]}` : ""}`;
  return id; // Ya es un nombre para mostrar ("Sonnet 5.5"), tal como lo escribe Claude.
}

/** Alias de la familia de un modelo ("claude-opus-5-5" → "opus"), o "". */
function modelFamily(id) {
  const lower = (id || "").toLowerCase();
  return CLAUDE_MODELS.find((m) => lower.includes(m.alias))?.alias ?? "";
}

/**
 * Estado del prompt de Claude, deducido de lo que tecleás. Se equivoca siempre
 * para el lado seguro: ante la duda, el prompt "tiene algo".
 *  - chars: caracteres escritos desde que quedó vacío.
 *  - text: esos caracteres, mientras el cursor no se haya movido (moved).
 *  - unsure: puede haber texto que no vimos escribir (historial, pegado, atajos).
 *  - menu: se ejecutó un comando "/" que puede haber abierto un menú.
 */
const emptyPrompt = () => ({ chars: 0, text: "", moved: false, unsure: false, menu: false, escAt: 0 });

function trackPrompt(s, data) {
  const p = s.prompt;
  // Pegado (bracketed paste): llega entero y no se sigue carácter a carácter.
  if (data.startsWith("\x1b[200~")) {
    p.chars++;
    p.unsure = true;
    return;
  }
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === "\x1b") {
      const seq = data.slice(i).match(/^\x1b(?:\[[0-9;<?]*[ -/]*[@-~]|O.|[\s\S])?/)[0];
      i += seq.length - 1;
      if (seq === "\x1b") {
        // Esc cierra un menú; dos seguidos borran el prompt o abren el de "rewind".
        const now = Date.now();
        if (now - p.escAt < 1000) p.unsure = true;
        else p.menu = false;
        p.escAt = now;
      } else if (seq === "\x1b\r") {
        p.chars++; // Shift+Enter: salto de línea.
        p.moved = true;
      } else if (/^\x1b[[O][0-9;]*[AB]$/.test(seq)) {
        p.unsure = true; // ↑↓: pueden traer un mensaje del historial.
      } else if (/^\x1b(?:[[O][0-9;]*[CDHF]|\[[0-9;]*~|[^[O])$/.test(seq)) {
        p.moved = true; // Cursor, Inicio/Fin, Supr y atajos con Alt.
      }
      // El resto (foco, mouse) no toca el prompt.
      continue;
    }
    if (c === "\x03") {
      // Ctrl+C borra el prompt o cierra el menú (trabajando, en cambio, interrumpe).
      if (s.status !== "working") Object.assign(p, emptyPrompt());
    } else if (c === "\r") {
      // Un comando "/" se ejecuta sin pasar por UserPromptSubmit: el prompt queda
      // vacío, pero si no llevaba argumentos puede haber abierto un menú.
      if (p.chars && !p.moved && !p.unsure && p.text.startsWith("/")) {
        const hasArgs = /\s\S/.test(p.text);
        Object.assign(p, emptyPrompt(), { menu: !hasArgs });
      }
      // Un mensaje común se confirma con el hook UserPromptSubmit.
    } else if (c === "\x7f" || c === "\b") {
      if (!p.moved && p.chars) {
        p.chars--;
        p.text = p.text.slice(0, -1);
      }
    } else if (c === "\x12") {
      p.unsure = true; // Ctrl+R: búsqueda en el historial.
    } else if (c < " ") {
      p.moved = true; // Tab, Ctrl+U, Ctrl+W…: cambian el texto de formas que no seguimos.
      if (c === "\t" && p.chars) p.unsure = true;
    } else {
      p.chars++;
      if (!p.moved) p.text += c;
    }
  }
}

/** Por qué no se puede cambiar el modelo ahora mismo, o null si se puede. */
function modelBlock(s) {
  if (!isRunning(s)) return null; // Sin proceso: se aplica al lanzar.
  if (!s.hooked) return t("Esperá a que Claude termine de arrancar.");
  if (s.modelSwitching) return t("Cambiando de modelo…");
  if (s.status === "working") return t("Claude está trabajando: esperá a que termine.");
  if (s.wait === "permission" || s.wait === "input") return t("Claude te está preguntando algo: respondé primero.");
  const p = s.prompt;
  if (p.chars || p.unsure) return t("Tenés texto escrito en el prompt. Mandalo o borralo (Ctrl+C) para cambiar de modelo.");
  if (p.menu) return t("Puede haber un menú abierto en la terminal. Cerralo (Esc) para cambiar de modelo.");
  return null;
}

/** Modelo informado por Claude. Si lo cambiaste a mano con /model, el combo lo sigue. */
function setModel(s, model) {
  s.model = model;
  learnVersion(modelName(model));
  const family = modelFamily(model);
  if (s.modelChoice && family && family !== s.modelChoice) {
    s.modelChoice = family;
    saveState();
  }
}

const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>';

/**
 * Chip del modelo (solo sesiones de Claude). Hay uno flotante, junto a los botones
 * de arriba a la derecha, y otro en el encabezado que se usa en vista de columnas.
 */
function modelChipEl(s, className) {
  if (s.agent !== "claude") return null;
  const chip = h("button", { type: "button", className },
    h("span", { className: "model-name" }), h("span", { className: "model-chevron", innerHTML: CHEVRON }));
  chip.addEventListener("click", (e) => {
    e.stopPropagation();
    openModelMenu(s, chip);
  });
  s.modelChips.push(chip);
  return chip;
}

function renderModel(s) {
  if (!s.modelChips.length) return;
  const known = s.model || s.modelChoice;
  const block = modelBlock(s);
  for (const chip of s.modelChips) {
    chip.querySelector(".model-name").textContent = known ? modelName(known) : t("Modelo");
    chip.classList.toggle("unknown", !known);
    chip.classList.toggle("blocked", !!block);
    chip.title = block ?? (isRunning(s) ? t("Cambiar de modelo") : t("Modelo para la próxima vez que se lance"));
  }
}

function openModelMenu(s, chip) {
  if (!menu.hidden) return hideMenu();
  const block = modelBlock(s);
  const current = modelFamily(s.model || s.modelChoice);
  showMenu(0, 0, [
    { header: t("Modelo") },
    block ? { note: block } : !isRunning(s) ? { note: t("Se aplica la próxima vez que se lance la sesión.") } : null,
    ...CLAUDE_MODELS.map((m) => ({
      label: modelName(m.alias),
      hint: m.alias === current ? "✓" : "",
      disabled: !!block,
      action: () => chooseModel(s, m.alias),
    })),
  ]);
  // Se despliega hacia abajo, alineado con el borde derecho del chip.
  const r = chip.getBoundingClientRect();
  const { width, height } = menu.getBoundingClientRect();
  const top = Math.min(r.bottom + 4, innerHeight - height - 4);
  menu.style.left = `${Math.max(4, Math.min(r.right - width, innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, top)}px`;
}

/** Respuesta de Claude a `/model`: "Set model to Fable 5.2 and saved…" o "Kept model as Sonnet 5.5". */
const MODEL_REPLY = /(Set model to|Kept model as) (.+?)(?: and saved as your default.*)?\s*$/;

/** Respuestas a `/model` en la terminal a partir de la línea `from`: [{ kept, name }]. */
function modelReplies(term, from) {
  const buf = term.buffer.active;
  const out = [];
  for (let i = Math.max(0, from); i < buf.length; i++) {
    const m = buf.getLine(i)?.translateToString(true).match(MODEL_REPLY);
    if (m) out.push({ kept: m[1] === "Kept model as", name: m[2].trim() });
  }
  return out;
}

async function chooseModel(s, alias) {
  if (modelFamily(s.model || s.modelChoice) === alias) return s.term?.focus();
  // Se revalida: algo pudo cambiar mientras el menú estaba abierto.
  if (modelBlock(s)) return renderModel(s);
  if (!isRunning(s)) {
    s.modelChoice = alias;
    saveState();
    return renderModel(s);
  }
  const previous = { model: s.model, modelChoice: s.modelChoice };
  s.modelSwitching = true;
  renderModel(s);
  const { term } = s;
  const from = term.buffer.active.length - term.rows * 2;
  const before = modelReplies(term, from).length;
  const write = (data) => invoke("write_session", { id: s.id, data });
  let reply = null;
  try {
    // El Enter va aparte: junto con el texto, la TUI lo tomaría como parte de un pegado.
    await write(`/model ${alias}`);
    await new Promise((r) => setTimeout(r, 120));
    await write("\r");
    // Manda lo que conteste Claude: puede no cambiarlo (sin créditos, sin acceso…).
    for (let t = 0; t < 30 && !reply && isRunning(s); t++) {
      await new Promise((r) => setTimeout(r, 200));
      const replies = modelReplies(term, from);
      if (replies.length > before) reply = replies.at(-1);
    }
  } catch { /* la sesión terminó en el medio */ }
  s.modelSwitching = false;
  if (reply && !reply.kept) {
    s.model = reply.name;
    s.modelChoice = alias;
    learnVersion(reply.name);
  } else {
    Object.assign(s, previous);
    if (reply) s.model = reply.name; // "Kept model as …": sigue con el que tenía.
  }
  saveState();
  renderModel(s);
  term.focus();
}

/* ───────── Actualización de CLI ───────── */

const versions = (cli, refresh) => invoke("cli_versions", { cli, refresh });
const checkUpdates = createUpdater({
  h, store, versions, windows: IS_WINDOWS,
  installed: cli => agents.some(a => a.id === cli && a.available),
  busy: cli => ({
    running: [...sessions.values()].some(s => s.agent === cli && isRunning(s)),
    updating: [...sessions.values()].some(s => s.update?.cli === cli && isRunning(s)),
  }),
  launch: (cli, target) => addSession({
    agent: cli + "-update", update: { cli, target }, cwd: homeDir,
    name: (language === "en" ? "Update " : "Actualizar ") + cliNames[cli],
  }),
});

async function afterUpdate(s) {
  const { cli, target } = s.update;
  const info = await versions(cli, true).catch(() => null);
  if (!sessions.has(s.id) || !s.term) return;
  const message = verification(info, target, s.code);
  s.term.writeln("\r\n" + cliNames[cli] + " · " + message);
}

/* ───────── Enlaces de la terminal ───────── */

const linkDialog = $("#link-dialog");
const linkUrlEl = $("#link-url");
const linkError = $("#link-error");
let pendingLink = "";

function confirmOpenLink(uri) {
  if (!/^(https?:\/\/|mailto:)/i.test(uri)) return;
  if (linkDialog.open) linkDialog.close();
  pendingLink = uri;
  linkUrlEl.textContent = uri;
  linkError.hidden = true;
  linkDialog.showModal();
  linkDialog.querySelector("button[type=submit]").focus();
}

$("#link-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await invoke("open_url", { url: pendingLink });
    linkDialog.close();
  } catch (err) {
    linkError.textContent = String(err);
    linkError.hidden = false;
  }
});
$("#link-cancel").addEventListener("click", () => linkDialog.close());
$("#link-copy").addEventListener("click", () => {
  navigator.clipboard.writeText(pendingLink).catch(() => {});
  linkDialog.close();
});
linkDialog.addEventListener("close", () => {
  pendingLink = "";
  sessions.get(activeId)?.term?.focus();
});

async function closeSession(id, { confirm = true } = {}) {
  const s = sessions.get(id);
  if (!s) return;
  if (s.starting) await s.ready;
  if (!sessions.has(id)) return;
  if (isRunning(s)) {
    if (confirm) {
      const note = s.workspace?.source ? (language === "en" ? "\nThe worktree, branch and changes will be kept." : "\nSe conservan el worktree, la rama y sus cambios.") : "";
      const ok = await ask(language === "en" ? `“${s.name}” is still running. Close the session?${note}` : `«${s.name}» sigue en ejecución. ¿Cerrar la sesión?${note}`, {
        title: t("Cerrar sesión"), kind: "warning", okLabel: t("Cerrar"), cancelLabel: t("Cancelar"),
      });
      if (!ok) return;
    }
    invoke("close_session", { id }).catch(() => {});
  }
  const ids = flatIds();
  const next = ids[ids.indexOf(id) + 1] ?? ids[ids.indexOf(id) - 1];
  const g = groupOf(s);
  g.ids.splice(g.ids.indexOf(id), 1);
  sessions.delete(id);
  if (s.history) s.history.reset();
  else clearPromptHistory(s);
  if (id === activeId) closeFind();
  s.term?.dispose();
  s.pane?.remove();
  renderGroups();
  if (view.includes(id)) {
    removeFromView(id);
    // Si no quedó nada en pantalla, mostrar la pestaña vecina (sin lanzar una guardada).
    if (!view.length && next && sessions.get(next).term) select(next);
  }
  updateEmpty();
  updateWaitingPill();
  saveState();
}

$("#resume-all").addEventListener("click", () => {
  const saved = flatIds().map((id) => sessions.get(id)).filter((s) => s.status === "saved" && !s.term);
  for (const s of saved) startSession(s, true);
  if (saved.length) select(saved[0].id);
});

// ───────────────────── Uso de la sesión activa ─────────────────────
// Claude entrega statusLine por evento. Codex muestra el saldo en el pie.
// No persistir ni compartir porcentajes entre terminales o cuentas.

const USAGE_WARN = 70;
const USAGE_ALERT = 80;
const USAGE_CRITICAL = 90;
const ACCOUNT_WINDOWS = [
  { key: "fiveHour", label: "5 h", name: "Límite de 5 horas" },
  { key: "sevenDay", label: "Semana", name: "Límite semanal" },
];
const usageEl = $("#usage");

const percent = (used) => `${Math.round(used)}%`;
const usageLevel = (used) => (used >= USAGE_CRITICAL ? "critical" : used >= USAGE_WARN ? "warn" : "");

/** "Se reinicia hoy a las 18:30 (en 2 h 10 min)". */
function resetText(resetsAt) {
  const date = new Date(resetsAt * 1000);
  const time = date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" });
  const day = date.toDateString() === new Date().toDateString()
    ? (language === "en" ? "today" : "hoy")
    : `${language === "en" ? "on" : "el"} ${date.toLocaleDateString(language, { weekday: "long", day: "numeric", month: "numeric" })}`;
  const minutes = Math.max(1, Math.round((date - Date.now()) / 60000));
  const [d, hours, min] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  const left = d ? `${d} d ${hours} h` : hours ? `${hours} h ${min} min` : `${min} min`;
  if (language === "en") return `Resets ${day} at ${time} (in ${left})`;
  return `Se reinicia ${day} a las ${time} (en ${left})`;
}

function agoText(at) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (language === "en") {
    if (minutes < 1) return "updated just now";
    const elapsed = minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`;
    return `updated ${elapsed} ago`;
  }
  if (minutes < 1) return "actualizado recién";
  if (minutes < 60) return `actualizado hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `actualizado hace ${hours} h` : `actualizado hace ${Math.floor(hours / 24)} d`;
}

function usageItems(s) {
  const usage = s && isRunning(s) ? currentUsage(s.agent, s.usage) : null;
  if (!usage) return [];
  const items = [];
  const { context } = usage;
  if (context != null) {
    items.push({
      group: t("Esta sesión"), label: t("Contexto"), used: context,
      title: language === "en" ? `Context used by “${s.name}”: ${percent(context)}` : `Contexto usado por «${s.name}»: ${percent(context)}`,
    });
  }
  for (const { key, label, name } of ACCOUNT_WINDOWS) {
    const w = usage[key];
    if (!w) continue;
    const title = [`${agentLabel(s.agent)} · ${t(name)}: ${percent(w.used)}`];
    if (w.resetsAt) title.push(resetText(w.resetsAt));
    if (s.usage.at) title.push(agoText(s.usage.at));
    items.push({
      group: t("Cuenta"), label: t(label), used: w.used, title: title.join("\n"),
    });
  }
  return items;
}

function usageRow({ label, used, title }) {
  const fill = h("i");
  fill.style.width = `${Math.min(100, Math.max(0, used))}%`;
  const row = h("div", { className: `usage-row ${usageLevel(used)}`, title },
    h("span", { className: "usage-label", textContent: label }),
    h("span", { className: "usage-bar" }, fill),
    h("span", { className: "usage-value", textContent: percent(used) }),
  );
  return row;
}

/** El más alto de los datos que pasan el umbral de aviso, o null. */
const usageAlert = (items) => items.filter((i) => i.used >= USAGE_ALERT).sort((a, b) => b.used - a.used)[0] ?? null;

function renderUsage() {
  const session = sessions.get(activeId);
  const items = usageItems(session);
  const sections = [t("Esta sesión"), t("Cuenta")].map((group) => {
    const rows = items.filter((i) => i.group === group);
    if (!rows.length) return null;
    const heading = group === t("Cuenta") ? `${group} · ${agentLabel(session.agent)}` : group;
    return h("section", {}, h("h3", { textContent: heading }), ...rows.map(usageRow));
  }).filter(Boolean);
  usageEl.replaceChildren(...sections);
  usageEl.hidden = sections.length === 0;

  const alert = usageAlert(items);
  filesToggle.classList.toggle("alert", !!alert);
  filesToggle.classList.toggle("critical", !!alert && alert.used >= USAGE_CRITICAL);
  const action = t(filesOpen ? "Ocultar archivos y uso (Ctrl+Shift+E)" : "Mostrar archivos y uso (Ctrl+Shift+E)");
  filesToggle.title = alert ? `${action}\n${alert.title}` : action;
  if (mini) renderMiniUsage();
}

function renderMiniUsage() {
  const el = $("#mini-usage");
  const alert = usageAlert(usageItems(sessions.get(activeId)));
  el.hidden = !alert;
  if (!alert) return;
  el.textContent = `${alert.label} ${percent(alert.used)}`;
  el.title = alert.title;
  el.classList.toggle("critical", alert.used >= USAGE_CRITICAL);
}

listen("agent-status", ({ payload }) => {
  const s = sessions.get(payload.id);
  if (s?.agent !== "claude" || !isRunning(s)) return;
  s.usage = { ...payload, at: Date.now() };
  if (s.id === activeId) renderUsage();
});

// Los textos de "en 2 h 10 min" envejecen, y las ventanas vencidas se ocultan.
setInterval(renderUsage, 30000);

// ───────────────────── Eventos del backend ─────────────────────

const decode = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

listen("pty-output", ({ payload }) => {
  sessions.get(payload.id)?.term?.write(decode(payload.data));
});

/**
 * Marca que la sesión necesita al usuario y avisa (pestaña, barra de tareas, toast).
 * `reason`: "done" (terminó), "permission" (pide permiso), "input" (hace una pregunta),
 * "error" (se cortó por un error) o null cuando solo lo sugiere la heurística de salida.
 */
function raiseAttention(s, reason, detail) {
  s.pendingPermission = null;
  // El mismo pedido puede llegar por dos eventos distintos: avisar una sola vez.
  if (reason && s.wait === reason && s.status === "waiting") return;
  s.status = "waiting";
  s.wait = reason;
  s.waitDetail = detail ?? "";
  s.waitAt = Date.now();
  const focused = document.hasFocus();
  // Si la estás mirando, no hace falta avisar.
  if (!(focused && visibleIds().includes(s.id))) s.attention = true;
  if (focused) return;
  invoke("request_attention").catch(() => {});
  if (!notifyOn) return;
  const agent = agentLabel(s.agent);
  const where = basename(s.cwd);
  const body =
    reason === "permission" ? `${agent} ${language === "en" ? "needs permission" : "pide permiso"}${detail ? `: ${detail}` : ""}`
    : reason === "input" ? `${agent} ${language === "en" ? "needs your response" : "necesita tu respuesta"}${detail ? `: ${detail}` : ""}`
    : reason === "error" ? `${agent} ${language === "en" ? "stopped due to an error" : "se detuvo por un error"} · ${where}`
    : reason === "done" ? `${agent} ${language === "en" ? "finished" : "terminó"} · ${where}`
    : `${agent} ${language === "en" ? "is waiting for your response" : "está esperando tu respuesta"} · ${where}`;
  invoke("notify", { id: s.id, title: s.name, body }).catch(() => {});
}

// Heurística de salida del PTY: vale para cualquier CLI.
listen("session-state", ({ payload }) => {
  const s = sessions.get(payload.id);
  if (!s || !isRunning(s)) return;
  if (s.hooked) {
    // Con hooks, la heurística solo mueve el indicador de actividad; los avisos
    // los dan los hooks, que saben exactamente qué pasó.
    if (payload.state === "working") {
      // Un aviso de "terminó" sin ver no se pisa por un redibujado de pantalla.
      if (!(s.wait === "done" && s.attention)) {
        s.status = "working";
        s.attention = false;
        s.wait = null;
      }
    } else if (s.pendingPermission && Date.now() - s.pendingPermission.at < 4000) {
      // Pidió permiso y se quedó quieto: el diálogo está en pantalla esperándote.
      raiseAttention(s, "permission", s.pendingPermission.detail);
    } else if (s.status === "working") {
      // Quedó en silencio sin avisar que terminó (p. ej. lo interrumpiste con Esc).
      s.status = "waiting";
    }
  } else if (payload.state === "working") {
    s.status = "working";
    s.attention = false;
    s.wait = null;
  } else if (payload.attention) {
    raiseAttention(s, null);
  } else {
    s.status = "waiting";
  }
  renderTab(s);
  // El agente se detuvo: es el momento en que más probablemente cambió la carpeta.
  if (payload.state !== "working") {
    if (!s.hooked) s.history?.finish();
    if (s.cwd === filesRoot) refreshFiles();
    refreshBranch(s);
  }
});

// Hooks de Claude Code: señal exacta de qué está pasando en la sesión.
const hookLog = [];
listen("agent-hook", ({ payload }) => {
  const { prompt, reply, ...event } = payload;
  hookLog.push({ ...event, at: Date.now() });
  if (hookLog.length > 200) hookLog.shift();
  const s = sessions.get(payload.id);
  if (!s || !isRunning(s)) return;
  s.hooked = true;
  if (payload.model) setModel(s, payload.model);
  switch (payload.event) {
    case "UserPromptSubmit":
      s.history?.confirmed(prompt);
      s.prompt = emptyPrompt();
      s.status = "working";
      s.attention = false;
      s.wait = null;
      s.pendingPermission = null;
      break;
    case "PermissionRequest":
      // Se dispara también cuando el modo automático resuelve el permiso solo, así
      // que todavía no es un aviso: se confirma si la sesión queda quieta (ver la
      // heurística) o cuando Claude manda su notificación de permiso.
      s.pendingPermission = { at: Date.now(), detail: payload.toolName ? `usar ${payload.toolName}` : "" };
      break;
    case "Stop":
      s.history?.finish(reply);
      raiseAttention(s, "done");
      break;
    case "StopFailure":
      raiseAttention(s, "error");
      break;
    case "Notification": {
      const type = payload.notificationType ?? "";
      const message = payload.message ?? "";
      if (type === "permission_prompt") {
        raiseAttention(s, "permission", s.pendingPermission?.detail || message);
      } else if (["elicitation_dialog", "elicitation_url_dialog", "agent_needs_input"].includes(type)) {
        raiseAttention(s, "input", message);
      } else if (type === "idle_prompt" && s.status === "working") {
        // Recordatorio de inactividad: solo sirve si no habíamos avisado ya.
        raiseAttention(s, "done");
      }
      // El resto (login, cuotas, plugins…) no requiere que hagas nada en la sesión.
      break;
    }
    case "PostModelSwitch":
      // Si había un menú abierto, era el selector de /model y ya se cerró: lo que se
      // tecleó ahí (flechas, búsqueda) no fue al prompt, que quedó vacío.
      if (s.prompt.menu) s.prompt = emptyPrompt();
      break;
    default: // SessionStart y otros: solo confirman que los hooks están activos.
  }
  renderTab(s);
});

// Click en una notificación (solo Windows avisa del click): ir a esa sesión.
listen("focus-session", ({ payload }) => select(payload));

listen("session-title", ({ payload }) => {
  const s = sessions.get(payload.id);
  if (!s) return;
  const title = payload.title.trim();
  // ConPTY arranca con la ruta del ejecutable como título: no aporta nada.
  if (!title || /\.(exe|cmd|bat|com)\b/i.test(title)) return;
  s.title = title;
  renderTab(s);
});

listen("session-exit", async ({ payload }) => {
  const s = sessions.get(payload.id);
  if (s?.starting) await s.ready;
  if (!sessions.has(payload.id)) return;
  if (!s?.term) return;
  // Retomar falló enseguida (p. ej. no había conversación previa): arrancar de cero.
  if (s.resumed && ["claude", "antigravity"].includes(s.agent) && payload.code && Date.now() - s.startedAt < 10000) {
    if (s.agent === "claude") newConversation(s);
    s.term.writeln("\r\n\x1b[90m[no había una conversación para retomar; iniciando una nueva]\x1b[0m\r\n");
    launch(s, false);
    saveState();
    return;
  }
  s.status = "exited";
  s.usage = null;
  if (!s.hooked) s.history?.finish();
  s.code = payload.code;
  saveState();
  s.attention = false;
  s.term.writeln(`\r\n\x1b[90m[proceso finalizado${payload.code ? ` · código ${payload.code}` : ""}]\x1b[0m`);
  renderTab(s);
  renderUsage();
  if (s.update) afterUpdate(s);
});

window.addEventListener("focus", () => {
  for (const id of visibleIds()) {
    const s = sessions.get(id);
    refreshBranch(s);
    if (s?.attention) {
      s.attention = false;
      renderTab(s);
    }
  }
});

new ResizeObserver(() => requestAnimationFrame(fitVisible)).observe(panesEl);

document.addEventListener("keydown", (e) => {
  if (!menu.hidden && e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    hideMenu();
    return;
  }
  if (isZoomMod(e) && !e.altKey) {
    const step = { "+": 1, "=": 1, "-": -1, "0": 0 }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      if (step) stepZoom(step);
      else setZoom(1);
      return;
    }
  }
  if (document.querySelector("dialog[open]")) return;
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || (IS_MAC && e.metaKey);
  if (mod && e.shiftKey && !e.altKey && key === "h" && sessions.get(activeId)?.history) {
    e.preventDefault();
    e.stopPropagation();
    sessions.get(activeId).history.open();
    return;
  }
  if (key === "escape" && !$("#find").hidden) {
    e.preventDefault();
    e.stopPropagation();
    closeFind();
    sessions.get(activeId)?.term?.focus();
    return;
  }
  if (mod && !e.altKey && !e.shiftKey && ["f", "k"].includes(key)) {
    e.preventDefault();
    e.stopPropagation();
    if (key === "f") openFind(sessions.get(activeId));
    else openCommands();
    return;
  }
  if (mod && e.shiftKey && key === "j") {
    e.preventDefault();
    e.stopPropagation();
    const first = pending()[0];
    if (first) select(first.id);
    return;
  }
  if (e.ctrlKey && e.key === "Tab") {
    e.preventDefault();
    cycle(e.shiftKey ? -1 : 1);
  } else if (e.ctrlKey && e.shiftKey && key === "t") {
    e.preventDefault();
    openDialog();
  } else if (e.ctrlKey && e.shiftKey && key === "b") {
    e.preventDefault();
    setSidebarCollapsed(!sidebarCollapsed);
  } else if (e.ctrlKey && e.shiftKey && key === "e") {
    e.preventDefault();
    setFilesOpen(!filesOpen);
  } else if (e.ctrlKey && e.shiftKey && key === "m") {
    e.preventDefault();
    toggleMini();
  } else if (e.key === "F2" && activeId) {
    e.preventDefault();
    startRename(activeId);
  }
}, true);

// ───────────────────────── Zoom ─────────────────────────
// Con los atajos de un navegador: Ctrl + rueda, Ctrl + "+" / "-" y Ctrl+0 (⌘ en macOS).
// Cambia solo la letra de las terminales; la ventana completa y el modo mini recuerdan
// cada uno su nivel.

const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const IS_MAC = navigator.userAgent.includes("Mac");
const isZoomMod = (e) => (IS_MAC ? e.metaKey : e.ctrlKey);
const zoomBadge = h("div", { className: "zoom-badge", hidden: true });
zoomBadge.setAttribute("role", "status");
document.body.append(zoomBadge);
let zoomBadgeTimer = 0;
let zoom = 1;

const zoomKey = () => (mini ? "miniZoom" : "zoom");
const savedZoom = () => {
  const value = Number(store.get(zoomKey(), "1"));
  return ZOOM_LEVELS.includes(value) ? value : 1;
};

const termFontSize = () => TERM_FONT_SIZE * zoom;

function applyZoom(value) {
  zoom = value;
  for (const s of sessions.values()) if (s.term) s.term.options.fontSize = termFontSize();
  // Las que no están en pantalla se ajustan cuando se muestran.
  requestAnimationFrame(fitVisible);
}

/** Cambio pedido por el usuario: se aplica, se guarda y se muestra el porcentaje. */
function setZoom(value) {
  applyZoom(value);
  store.set(zoomKey(), String(value));
  zoomBadge.textContent = `${Math.round(value * 100)}%`;
  zoomBadge.hidden = false;
  clearTimeout(zoomBadgeTimer);
  zoomBadgeTimer = setTimeout(() => { zoomBadge.hidden = true; }, 1200);
}

function stepZoom(direction) {
  const i = ZOOM_LEVELS.indexOf(zoom) + direction;
  setZoom(ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, i))]);
}

/** Recorrido acumulado de la rueda: un touchpad manda muchos movimientos chiquitos. */
let wheelTravel = 0;
window.addEventListener("wheel", (e) => {
  if (!isZoomMod(e)) return;
  // Que la terminal no haga scroll al mismo tiempo.
  e.preventDefault();
  e.stopPropagation();
  wheelTravel += e.deltaY;
  if (Math.abs(wheelTravel) < 50) return;
  stepZoom(wheelTravel < 0 ? 1 : -1);
  wheelTravel = 0;
}, { capture: true, passive: false });

// ───────────────────── Modo mini ─────────────────────
// Picture-in-picture: la ventana se achica, queda siempre encima y muestra una sola
// sesión, la que te necesita. Si otra pide algo, salta a esa. Se responde ahí mismo,
// en su terminal. Al salir vuelve todo como estaba (tamaño, posición, columnas).

const appWindow = getCurrentWindow();
const windowBar = $("#window-bar");
if (IS_WINDOWS) {
  const minimizeButton = $("#window-min");
  const maximizeButton = $("#window-max");
  const dragRegion = $("#window-drag");
  async function updateMaximizeButton() {
    const maximized = await appWindow.isMaximized();
    maximizeButton.textContent = maximized ? "\uE923" : "\uE922";
    maximizeButton.title = maximized ? t("Restaurar") : t("Maximizar");
    maximizeButton.setAttribute("aria-label", maximizeButton.title);
  }
  async function toggleMaximize() {
    if (await appWindow.isMaximized()) await appWindow.unmaximize();
    else await appWindow.maximize();
  }
  minimizeButton.onclick = () => appWindow.minimize();
  maximizeButton.onclick = toggleMaximize;
  dragRegion.ondblclick = toggleMaximize;
  $("#window-close").onclick = () => appWindow.close();
  appWindow.setDecorations(false).then(() => {
    minimizeButton.before(filesToggle);
    windowBar.hidden = false;
    updateMaximizeButton();
    appWindow.onResized(updateMaximizeButton);
    document.addEventListener("languagechange", updateMaximizeButton);
  }).catch(console.error);
}
const miniBar = $("#mini-bar");
const miniNext = $("#mini-next");
/** Mientras está activo: lo necesario para volver ({ view, weights, activeId, bounds }). */
let mini = null;
let miniSyncQueued = false;

/** Cuánto apura lo que espera una sesión (menor = más urgente), o null si no espera nada. */
// 0 = te bloquea (permiso, pregunta, error): el modo mini salta a ella.
// 1 = terminó o parece esperar y todavía no la viste: solo suma al contador.
function miniRank(s) {
  if (!isRunning(s) || s.status !== "waiting") return null;
  if (["permission", "input", "error"].includes(s.wait)) return 0;
  return s.attention ? 1 : null;
}

/** Sesiones esperándote, de la más urgente a la menos (y a igualdad, la que espera hace más). */
function miniQueue() {
  return [...sessions.values()]
    .filter((s) => miniRank(s) !== null)
    .sort((a, b) => miniRank(a) - miniRank(b) || (a.waitAt ?? 0) - (b.waitAt ?? 0));
}

function scheduleMiniSync() {
  if (!mini || miniSyncQueued) return;
  miniSyncQueued = true;
  queueMicrotask(() => {
    miniSyncQueued = false;
    miniSync();
  });
}

/** Elige qué sesión mostrar y refresca la barra. */
function miniSync() {
  if (!mini) return;
  const current = sessions.get(activeId);
  const queue = miniQueue();
  const best = queue[0];
  const currentRank = current ? miniRank(current) : null;
  // Solo un pedido que bloquea saca de la vista a una sesión que no te está bloqueando.
  if (best && best !== current && miniRank(best) === 0 && currentRank !== 0) {
    select(best.id);
    return; // select vuelve a disparar el sync
  }
  if (!current || !isRunning(current)) {
    const fallback = flatIds().map((id) => sessions.get(id)).find(isRunning);
    if (fallback && fallback !== current) return select(fallback.id);
  }
  renderMiniBar(sessions.get(activeId), queue);
}

/** Qué está pasando en la sesión, en una línea (barra del modo mini y mascota). */
function statusText(s) {
  if (miniRank(s) !== null || (s.status === "waiting" && s.wait)) {
    const status = t(WAIT_LABEL[s.wait]) ?? t("Esperando tu respuesta");
    return s.waitDetail && s.wait !== "done" ? `${status}: ${s.waitDetail}` : status;
  }
  return s.status === "working" ? (s.title || t("Trabajando…")) : t(STATUS_LABEL[s.status]) ?? "";
}

function renderMiniBar(s, queue) {
  miniBar.classList.toggle("urgent", !!s && miniRank(s) === 0);
  $("#mini-logo").replaceChildren(s ? logoEl(s.agent) : "");
  $("#mini-name").textContent = s?.name ?? t("Sin sesiones en curso");
  const status = s ? statusText(s) : "";
  $("#mini-status").textContent = status;
  $("#mini-status").title = status;
  // Modelo de Claude, solo informativo: en modo mini no se cambia.
  const model = s?.agent === "claude" ? s.model || s.modelChoice : "";
  $("#mini-model").hidden = !model;
  $("#mini-model").textContent = model ? `· ${modelName(model)}` : "";
  renderMiniUsage();
  const others = queue.filter((o) => o !== s);
  miniNext.hidden = others.length === 0;
  miniNext.textContent = language === "en" ? `+${others.length} waiting` : `+${others.length} esperando`;
  miniNext.title = `${language === "en" ? "Go to" : "Ir a"} ${others.map((o) => `«${o.name}»`).join(", ")}`;
}

/** Área de trabajo del monitor donde está la ventana (en píxeles físicos). */
async function workArea() {
  const m = await currentMonitor().catch(() => null);
  return m?.workArea ?? (m ? { position: m.position, size: m.size } : null);
}

/** `preferId`: la sesión pedida (botón de su panel); si no, la que más te necesita. */
async function enterMini(preferId) {
  if (mini) return;
  const running = [...sessions.values()].filter(isRunning);
  if (!running.length) return;
  hideMenu();
  closeFind();
  const [position, size, maximized] = await Promise.all([
    appWindow.outerPosition(), appWindow.innerSize(), appWindow.isMaximized(),
  ]);
  mini = { view: [...view], weights: [...weights], activeId, bounds: { position, size, maximized } };

  // Una sola columna: la sesión que más te necesita, o la que estabas mirando.
  const current = sessions.get(activeId);
  const urgent = miniQueue().find((s) => miniRank(s) === 0);
  const preferred = sessions.get(preferId);
  const start = (preferred && isRunning(preferred) ? preferred : null)
    ?? urgent ?? (current && isRunning(current) ? current : running[0]);
  view.splice(0, view.length, start.id);
  weights.splice(0, weights.length, 1);
  document.documentElement.classList.add("mini");
  miniBar.hidden = false;
  applyZoom(savedZoom());

  if (maximized) await appWindow.unmaximize();
  await appWindow.setDecorations(false);
  await appWindow.setAlwaysOnTop(true);
  await appWindow.setShadow(true).catch(() => {});
  await appWindow.setMinSize(new LogicalSize(320, 180));
  const scale = await appWindow.scaleFactor();
  let saved = null;
  try { saved = JSON.parse(store.get("miniBounds", "null")); } catch { /* sin guardar */ }
  // El tamaño se guarda en píxeles lógicos, para que no cambie entre monitores con otra escala.
  const w = Math.round((saved?.width ?? 560) * scale);
  const hgt = Math.round((saved?.height ?? 340) * scale);
  await appWindow.setSize(new PhysicalSize(w, hgt));
  const area = await workArea().catch(() => null);
  if (area) {
    const margin = Math.round(16 * scale);
    const inside = (x, y) => x >= area.position.x && y >= area.position.y
      && x + w <= area.position.x + area.size.width && y + hgt <= area.position.y + area.size.height;
    const [x, y] = saved && inside(saved.x, saved.y)
      ? [saved.x, saved.y]
      : [area.position.x + area.size.width - w - margin, area.position.y + area.size.height - hgt - margin];
    await appWindow.setPosition(new PhysicalPosition(x, y)).catch(() => {});
  }
  select(start.id);
}

async function exitMini() {
  if (!mini) return;
  const state = mini;
  const shown = activeId;
  // El tamaño y lugar que le diste a la ventana mini se recuerdan para la próxima.
  try {
    const [pos, size, scale] = await Promise.all([
      appWindow.outerPosition(), appWindow.innerSize(), appWindow.scaleFactor(),
    ]);
    const { width, height } = size.toLogical(scale);
    store.set("miniBounds", JSON.stringify({ x: pos.x, y: pos.y, width, height }));
  } catch { /* no se guarda */ }
  mini = null;
  document.documentElement.classList.remove("mini");
  miniBar.hidden = true;
  applyZoom(savedZoom());

  await appWindow.setAlwaysOnTop(false);
  if (windowBar.hidden) await appWindow.setDecorations(true);
  await appWindow.setMinSize(new LogicalSize(760, 480));
  const { position, size, maximized } = state.bounds;
  // Primero la posición: si el modo mini quedó en un monitor con otra escala, Windows
  // reescala la ventana al cambiar de monitor y pisaría el tamaño.
  await appWindow.setPosition(new PhysicalPosition(position.x, position.y));
  await appWindow.setSize(new PhysicalSize(size.width, size.height));
  await appWindow.setPosition(new PhysicalPosition(position.x, position.y));
  if (maximized) await appWindow.maximize();

  // Volver a las columnas de antes (sin las sesiones que se cerraron mientras tanto)
  // y dejar a la vista la que estabas atendiendo en el modo mini.
  view.length = 0;
  weights.length = 0;
  state.view.forEach((id, i) => {
    if (sessions.get(id)?.term) {
      view.push(id);
      weights.push(state.weights[i]);
    }
  });
  if (splits) splits = mapPanels(splits, id => view.includes(id) ? id : null);
  activeId = view.includes(state.activeId) ? state.activeId : view[0] ?? null;
  if (shown && sessions.get(shown)?.term) select(shown);
  else if (activeId) focusSession(activeId);
  else {
    layoutPanes();
    updateEmpty();
  }
}

/** Espera a que la ventana deje de cambiar de tamaño (como mucho, un par de segundos). */
async function windowSettled() {
  let last = "";
  let stable = 0;
  for (let i = 0; i < 40 && stable < 5; i++) {
    await new Promise((r) => setTimeout(r, 50));
    const now = `${innerWidth}x${innerHeight}@${devicePixelRatio}`;
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
}

let miniBusy = false;
async function toggleMini(preferId) {
  if (miniBusy) return;
  miniBusy = true;
  // Cambiar de modo redimensiona la ventana varias veces seguidas. Si cada tamaño
  // intermedio llega al proceso, algunos CLIs se quedan dibujando con uno viejo
  // (angosto) hasta el próximo resize: se les avisa una sola vez, al final.
  holdFit = true;
  try {
    await (mini ? exitMini() : enterMini(typeof preferId === "string" ? preferId : undefined));
  } catch (err) {
    console.error("modo mini:", err);
  } finally {
    await windowSettled();
    holdFit = false;
    fitVisible();
    miniBusy = false;
  }
}

$("#mini-exit").addEventListener("click", () => toggleMini());
miniNext.addEventListener("click", () => {
  const next = miniQueue().find((s) => s.id !== activeId);
  if (next) select(next.id);
});
// Doble click en la barra: volver a la ventana completa.
miniBar.addEventListener("dblclick", (e) => {
  if (!e.target.closest("button")) toggleMini();
});

// ───────────────────── Mascota ─────────────────────
// Una figura animada en su propia ventana, siempre encima, que muestra qué hacen las
// sesiones aunque AgentDeck esté tapado o minimizado (ver src/pet). Acá solo se la
// prende o apaga y se le manda el estado; ella decide cómo mostrarlo.

const petBtn = $("#pet-toggle");
let petOn = store.get("pet", "0") === "1";
let petSyncQueued = false;

function setPet(on) {
  petOn = on;
  store.set("pet", on ? "1" : "0");
  petBtn.classList.toggle("on", on);
  petBtn.setAttribute("aria-pressed", String(on));
  petBtn.title = on ? t("Mascota: cambiarla o cerrarla") : t("Elegir una mascota");
  invoke("set_pet", { on }).catch((err) => console.error("mascota:", err));
}

/** Las sesiones en curso, de la que más te necesita a la que menos. */
function petState() {
  const queue = miniQueue();
  const rest = flatIds().map((id) => sessions.get(id)).filter((s) => isRunning(s) && !queue.includes(s));
  return {
    theme: resolvedTheme,
    colors: appearance.value[resolvedTheme].ui,
    sessions: [...queue, ...rest].map((s) => {
      const rank = miniRank(s);
      const state = rank === 0 ? "urgent" : rank === 1 ? "ready" : s.status === "working" ? "working" : "idle";
      return { id: s.id, name: s.name, state, text: statusText(s) };
    }),
  };
}

function schedulePetSync() {
  if (!petOn || petSyncQueued) return;
  petSyncQueued = true;
  queueMicrotask(() => {
    petSyncQueued = false;
    emitTo("pet", "pet-state", petState()).catch(() => {});
  });
}

/** Elige qué mascota se muestra (y la prende si estaba apagada). */
function pickPet(id) {
  store.set("petKind", petKind(id).id);
  // Si ya está abierta, se recarga con la nueva; si no, la lee al abrirse.
  emitTo("pet", "pet-kind", petKind(id).id).catch(() => {});
  if (!petOn) setPet(true);
}

/** El selector: se elige la mascota antes de abrirla (o se cambia la que está). */
function showPetMenu(x, y) {
  const current = petOn ? petKind(store.get("petKind")).id : null;
  showMenu(x, y, [
    { header: t("Mascota") },
    ...PET_KINDS.map((kind) => ({
      label: kind.label,
      color: kind.id === current ? "var(--accent)" : "transparent",
      action: () => pickPet(kind.id),
    })),
    ...(petOn ? [{ separator: true }, { label: t("Cerrar mascota"), action: () => setPet(false) }] : []),
  ]);
}

// El click siempre abre el selector; con una prendida, ahí mismo se la cierra.
petBtn.addEventListener("click", () => {
  const box = petBtn.getBoundingClientRect();
  showPetMenu(box.left, box.top);
  // Encima del botón, no tapándolo.
  menu.style.top = `${Math.max(4, box.top - menu.offsetHeight - 4)}px`;
});
petBtn.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  showPetMenu(e.clientX, e.clientY);
});
// La ventana de la mascota terminó de cargar y pide el estado actual.
listen("pet-ready", schedulePetSync);
// Se la ocultó desde su propia ventana.
listen("pet-hide", () => setPet(false));

// ───────────────────── Diálogo "Nueva sesión" ─────────────────────

const dialog = $("#new-dialog");
const picker = $("#agent-picker");
const fName = $("#f-name");
const fCwd = $("#f-cwd");
const fCwdError = $("#f-cwd-error");
const fArgs = $("#f-args");
const fError = $("#f-error");
const fGroup = $("#f-group");
const fOpen = $("#f-open");
let pickedAgent = "claude";
let pendingDirectoryCheck = null;

function setFolderError(message = "", invalid = false) {
  fCwd.setAttribute("aria-invalid", String(invalid));
  fCwdError.hidden = !message;
  fCwdError.textContent = message;
}

function agentCard(agent, onPick) {
  const card = h("button", { type: "button", className: "agent-card" },
    logoEl(agent.id),
    h("span", { className: "agent-label", textContent: agent.label }),
    agent.available ? null : h("span", { className: "agent-missing", textContent: t("no instalado") }),
  );
  card.dataset.agent = agent.id;
  card.disabled = !agent.available;
  card.title = agent.path ?? (agent.available ? "" : t("No se encontró en el PATH"));
  card.addEventListener("click", () => onPick(agent.id));
  return card;
}

function pick(id) {
  pickedAgent = id;
  for (const card of picker.children) card.classList.toggle("picked", card.dataset.agent === id);
  fName.placeholder = id ? agentLabel(id) : t("Sin agentes disponibles");
}

/**
 * Abre el diálogo. `cwd` fuerza la carpeta (p. ej. al invocar `agent` desde una
 * terminal), `groupId` preselecciona el grupo donde quedará la pestaña y `name`
 * sugiere un nombre (queda seleccionado: escribir encima lo reemplaza).
 */
let dialogPlacement = null;
function openDialog(agentId, cwd, groupId, name, placement = null) {
  if (dialog.open) {
    if (cwd) {
      fCwd.value = cwd;
      setFolderError();
    }
    return;
  }
  hideMenu();
  dialogPlacement = placement;
  const remembered = store.get("lastAgent", "claude");
  const usable = (id) => agents.some((a) => a.id === id && a.available);
  const initial = [agentId, remembered, "claude"].find(usable) ?? agents.find((a) => a.available)?.id ?? null;
  $("#favorite").checked = false;
  fName.value = name ?? "";
  fArgs.value = "";
  fError.hidden = true;
  setFolderError();
  pendingDirectoryCheck = null;
  fOpen.disabled = false;
  fCwd.value = cwd || store.get("lastCwd", fCwd.value);
  fGroup.replaceChildren(
    h("option", { value: "", textContent: t("Sin grupo") }),
    ...groups.map((g) => h("option", { value: g.id, textContent: g.name })),
  );
  fGroup.value = groupId ?? "";
  $("#field-group").hidden = groups.length === 0;
  pick(initial);
  dialog.showModal();
  fName.focus();
  fName.select();
}

$("#new-btn").addEventListener("click", () => openDialog());
$("#new-group-btn").addEventListener("click", () => startGroupRename(createGroup()));
$("#f-cancel").addEventListener("click", () => dialog.close());
fCwd.addEventListener("input", () => setFolderError());
$("#f-browse").addEventListener("click", async () => {
  const dir = await pickFolder({ directory: true, defaultPath: fCwd.value || undefined, title: t("Carpeta de trabajo") });
  if (typeof dir === "string") {
    fCwd.value = dir;
    setFolderError();
  }
});

$("#new-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (pendingDirectoryCheck) return;
  if (!pickedAgent) {
    fError.textContent = t("No hay agentes ni terminales disponibles.");
    fError.hidden = false;
    return;
  }
  const cwd = fCwd.value.trim();
  fError.hidden = true;
  setFolderError();
  fOpen.disabled = true;
  const check = invoke("is_directory", { path: cwd || homeDir }).catch(() => null);
  pendingDirectoryCheck = check;
  const valid = await check;
  if (pendingDirectoryCheck !== check) return;
  pendingDirectoryCheck = null;
  fOpen.disabled = false;
  if (!dialog.open || fCwd.value.trim() !== cwd) return;
  if (!valid) {
    const message = valid === null
      ? t("No se pudo verificar la carpeta. Volvé a intentarlo.")
      : t("La ruta debe apuntar a una carpeta existente y accesible.");
    setFolderError(message, valid === false);
    fCwd.focus();
    return;
  }
  if ($("#favorite").checked) {
    saveFavorite({ cwd: cwd || homeDir, agent: pickedAgent });
  }
  store.set("lastAgent", pickedAgent);
  if (cwd) store.set("lastCwd", cwd);
  dialog.close();
  addSession({
    agent: pickedAgent,
    name: fName.value.trim(),
    cwd,
    args: fArgs.value.trim(),
  }, { group: groups.find((g) => g.id === fGroup.value) ?? root, placement: dialogPlacement });
});

function duplicate(s) {
  addSession({
    agent: s.agent, cwd: s.cwd, args: s.args,
    modelChoice: s.modelChoice, name: s.name + " · copia",
  }, { group: groupOf(s) });
}

let attentionOpen = false;
const pending = () => miniQueue().filter(s => s.attention);
$("#palette").addEventListener("close", () => {
  if (!$("#palette").open) attentionOpen = false;
});
function openAttention() {
  palette.open(t("Bandeja de atención"), () => pending().map(s => ({
    key: s.id, label: s.name, detail: [statusText(s), basename(s.cwd)].join(" · "),
    action: () => select(s.id),
  })), t("Filtrar pendientes · Ctrl+Shift+J para ir al primero"));
  attentionOpen = true;
}
waitingPill.onclick = openAttention;

function favorites() {
  try {
    const list = JSON.parse(store.get("favorites", "[]"));
    return list.filter(item => item?.cwd && agents.some(a => a.id === item.agent))
      .map(({ cwd, agent }) => ({ cwd, agent }));
  } catch { return []; }
}

function saveFavorite({ cwd, agent }) {
  const others = favorites().filter(item => item.cwd !== cwd);
  store.set("favorites", JSON.stringify([{ cwd, agent }, ...others]));
}

function favoriteEntries() {
  return favorites().map(project => ({
    label: "★ " + (basename(project.cwd) || project.cwd),
    detail: agentLabel(project.agent) + " · " + project.cwd,
    action: () => openDialog(project.agent, project.cwd),
  }));
}

function openFavorites() {
  palette.open(t("Proyectos favoritos"), () => {
    const current = sessions.get(activeId);
    const entries = favoriteEntries();
    if (current && !current.ephemeral) entries.push({
      label: t("Guardar proyecto actual"), detail: agentLabel(current.agent) + " · " + current.cwd,
      action: () => saveFavorite(current),
    });
    entries.push({ label: t("Agregar desde nueva sesión…"), action: () => {
      openDialog();
      $("#favorite").checked = true;
    } });
    for (const item of favorites()) entries.push({
      label: t("Quitar de favoritos"), detail: item.cwd,
      action: () => {
        store.set("favorites", JSON.stringify(favorites().filter(project => project.cwd !== item.cwd)));
        openFavorites();
      },
    });
    return entries;
  });
}

async function refreshBranch(s) {
  const workspace = s?.workspace;
  if (!workspace || s.starting || s.checkingBranch) return;
  s.checkingBranch = true;
  try {
    const branch = await invoke("workspace_branch", { workspace });
    if (s.workspace !== workspace || !sessions.has(s.id) || branch === workspace.branch) return;
    workspace.branch = branch;
    rememberWorktree(workspace);
    renderTab(s);
    saveState();
  } catch (error) {
    return String(error);
  } finally {
    s.checkingBranch = false;
  }
}

async function showWorkspace(s) {
  const workspace = s.workspace;
  if (!workspace) return;
  const details = $("#workspace-dialog");
  $("#workspace-info").textContent = describeWorkspace(workspace);
  $("#workspace-open").onclick = () => invoke("open_folder", { path: workspace.root })
    .catch(error => { $("#workspace-error").textContent = String(error); });
  $("#workspace-error").textContent = "";
  details.showModal();
  const error = await refreshBranch(s);
  if (details.open) {
    $("#workspace-info").textContent = describeWorkspace(workspace);
    $("#workspace-error").textContent = error ?? "";
  }
}

function openWorktrees() {
  palette.open(t("Worktrees guardados"), () => savedWorktrees().map(workspace => ({
    key: workspace.root, label: branchLabel(workspace), detail: workspace.root,
    action: () => {
      const existing = [...sessions.values()].find(s => s.workspace?.root === workspace.root);
      if (existing) return select(existing.id);
      addSession({ agent: "shell", name: basename(workspace.source), cwd: workspace.cwd, workspace });
    },
  })), t("Buscar por rama o carpeta…"));
}

function openCommands() {
  closeFind();
  hideMenu();
  const current = sessions.get(activeId);
  palette.open(t("Comandos"), () => {
    const items = [
      { label: t("Nueva sesión"), detail: "Ctrl+Shift+T", action: () => openDialog() },
      { label: t("Proyectos favoritos"), action: openFavorites },
      { label: t("Buscar actualizaciones de CLI"), action: () => checkUpdates(true) },
      { label: t("Configuración · Apariencia"), detail: IS_MAC ? "⌘," : "Ctrl+,", action: openSettings },
      { label: t("Worktrees guardados"), action: openWorktrees },
      { label: t("Bandeja de atención"), detail: t("Ctrl+Shift+J · Ir al primero"), action: openAttention },
      { label: t("Mostrar u ocultar archivos"), detail: "Ctrl+Shift+E", action: () => setFilesOpen(!filesOpen) },
    ];
    if (current) {
      if (!current.ephemeral) items.push({ label: t("Duplicar sesión"), action: () => duplicate(current) });
      if (!mini) items.push({ label: t("Renombrar sesión"), detail: "F2", action: () => startRename(current.id) });
      if (!current.paused) items.push({ label: t("Buscar en terminal"), detail: "Ctrl+F", action: () => openFind(current) });
      if (current.history) items.push({ label: t("Historial de prompts"), detail: "Ctrl+Shift+H", action: current.history.open });
      items.push(
        { label: t("Alternar modo mini"), detail: "Ctrl+Shift+M", action: () => toggleMini() },
      );
    }
    return [...items, ...favoriteEntries(), ...flatIds().map(id => {
      const s = sessions.get(id);
      return { key: id, label: s.name, detail: agentLabel(s.agent) + " · " + s.cwd, action: () => select(id) };
    })];
  }, t("Buscar sesión, proyecto o acción…"));
}

$("#commands").onclick = openCommands;
$("#favorites").onclick = openFavorites;

// ───────────────────────── Arranque ─────────────────────────

async function init() {
  const [list, home] = await Promise.all([invoke("list_agents"), invoke("home_dir")]);
  agents = list;
  homeDir = home ?? "";
  fCwd.value = homeDir;
  picker.replaceChildren(...agents.map((a) => agentCard(a, pick)));
  $("#quick-launch").replaceChildren(
    ...agents.filter((a) => a.available).map((a) => agentCard(a, (id) => openDialog(id))),
  );
  // La terminal mide los glifos al crearse: la fuente tiene que estar cargada antes.
  await Promise.all(
    ["", "bold ", "italic ", "italic bold "].map((style) => document.fonts.load(style + '13px "JetBrains Mono"')),
  ).catch(() => {});
  restoreState();
  renderGroups();
  updateEmpty();
  // Si la app se abrió con `agent` desde una carpeta, ir directo al selector ahí.
  const dir = await invoke("launch_dir");
  if (dir) openDialog(undefined, dir);
  // Mismo pedido, pero llegado a una instancia que ya estaba abierta.
  listen("open-request", ({ payload }) => openDialog(undefined, payload));
  checkUpdates();
}

$("#settings-open").onclick = openSettings;
document.documentElement.lang = language;
const refreshMarkup = translateMarkup(document.body);
function updateSettingsTitle() {
  $("#settings-open").title = `${t("Configuración")} (${IS_MAC ? "⌘," : "Ctrl+,"})`;
}
updateSettingsTitle();
document.addEventListener("languagechange", () => {
  refreshMarkup();
  updateSettingsTitle();
  renderNotifyToggle();
  sidebarToggle.title = t(sidebarCollapsed ? "Expandir barra lateral (Ctrl+Shift+B)" : "Colapsar barra lateral (Ctrl+Shift+B)");
  petBtn.title = t(petOn ? "Mascota: cambiarla o cerrarla" : "Elegir una mascota");
  for (const session of sessions.values()) {
    renderTab(session);
    if (!session.pane) continue;
    session.history?.translate();
    renderModel(session);
    for (const button of session.pane.querySelectorAll(".pane-head-folder, .pane-folder")) {
      const folder = button.dataset.action === "open-folder";
      button.title = folder ? `${t("Abrir carpeta")}\n${session.cwd}` : t(MINI_TITLE);
      button.setAttribute("aria-label", t(folder ? "Abrir carpeta de la sesión" : "Modo mini con esta sesión"));
    }
  }
  for (const [selector, title] of [
    [".tab-close", "Cerrar sesión"], [".group-add", "Nueva sesión en este grupo"],
    [".group-dot", "Hay sesiones esperando tu respuesta"], [".split-divider", "Arrastrá para repartir el espacio"],
    [".pane-head", "Arrastrá para mover esta columna"], [".pane-close:not(.pane-head-folder)", "Quitar de la vista (la sesión sigue abierta)"],
  ]) {
    for (const element of document.querySelectorAll(selector)) element.title = t(title);
  }
  for (const missing of document.querySelectorAll(".agent-missing")) {
    missing.textContent = t("no instalado");
    missing.closest(".agent-card").title = t("No se encontró en el PATH");
  }
  for (const button of document.querySelectorAll(".resume-panel")) button.textContent = t("Iniciar sesión");
  updateEmpty();
  updateWaitingPill();
  renderFiles();
  renderUsage();
  schedulePetSync();
});
listen("open-settings", openSettings);
document.addEventListener("keydown", (event) => {
  if (isZoomMod(event) && event.key === "," && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) openSettings();
  }
}, true);
syncTheme();
applyZoom(savedZoom());
renderNotifyToggle();
setPet(petOn);
setFilesOpen(filesOpen);

init();

// Para depurar desde DevTools.
window.agentDeck = { sessions, groups, root, activeId: () => activeId, view: () => view, hookLog };
