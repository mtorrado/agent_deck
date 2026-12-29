import { t } from "./i18n.js";

const LIMIT = 100;
const MAX_TEXT = 12000;
const isShell = agent => agent === "cmd" || agent === "shell";
const lineAt = (buffer, row) => buffer.getLine(row)?.translateToString(!buffer.getLine(row + 1)?.isWrapped) ?? "";

// Leer sólo el texto visible de una línea de entrada. Nunca reconstruir
// contraseñas ni otras entradas ocultas a partir de las teclas.
function prefix(line, agent) {
  if (isShell(agent)) {
    return /^(?:(?:PS )?(?:[A-Za-z]:\\|\\\\|\/)[^>]*>|(?:\S+ )*[\w.@:~/-]*[$%#❯➜])\s*/.exec(line);
  }
  return /^\s*(?:[│┃]\s*)?(?:[›❯»>▸→]|You:)\s*/i.exec(line);
}

export function visiblePrompt(term, agent, submittedRow) {
  const buffer = term.buffer.active;
  const cursor = submittedRow ?? buffer.baseY + buffer.cursorY;
  let first = cursor;
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--;
  // Algunas interfaces dibujan los renglones siguientes con sangría propia.
  if (!isShell(agent)) {
    while (first > buffer.baseY && cursor - first < 20 && /^ {2,}\S/.test(lineAt(buffer, first))) {
      first--;
    }
  }
  const line = lineAt(buffer, first);
  const match = prefix(line, agent);
  if (!match || (submittedRow == null && first === cursor && buffer.cursorX <= match[0].length)) return;
  let text = line.slice(match[0].length);
  let end = first;
  while (end < cursor || buffer.getLine(end + 1)?.isWrapped) {
    const wrapped = buffer.getLine(++end).isWrapped;
    const part = lineAt(buffer, end);
    text += wrapped ? part : "\n" + part.slice(2);
  }
  text = text.trim();
  if (!text || (!isShell(agent) && /^[/!]/.test(text))) return;
  return { text, first, end };
}

// Las interfaces de pantalla completa suelen redibujar el prompt en otra
// fila al enviarlo. Buscarlo cerca de su posición antes de guardar el salto.
export function locatePrompt(buffer, agent, text, near) {
  const needle = text.split(/\r?\n/)[0].trim().slice(0, 60);
  if (!needle) return;
  for (let distance = 0; distance <= 80; distance++) {
    for (const row of distance ? [near - distance, near + distance] : [near]) {
      if (row < 0 || row >= buffer.length) continue;
      const line = lineAt(buffer, row);
      const match = prefix(line, agent);
      if (!match) continue;
      const body = line.slice(match[0].length).trim();
      if (body === needle || (needle.length === 60 && body.startsWith(needle))
        || (body.length >= 8 && needle.startsWith(body) && buffer.getLine(row + 1)?.isWrapped)) return row;
    }
  }
}

// Codex mueve el mensaje al transcript y vuelve a dibujar el editor vacío.
// ConPTY puede entregar ese cuadro antes de mostrar el pegado en el editor.
export function lastCodexPrompt(buffer) {
  const cursor = buffer.baseY + buffer.cursorY;
  let editor = cursor;
  while (editor >= buffer.baseY && !/^\s*›/.test(lineAt(buffer, editor))) editor--;
  if (editor < buffer.baseY) return;
  for (let first = editor - 1; first >= Math.max(0, editor - 120); first--) {
    const match = /^\s*›\s+(.+)/.exec(lineAt(buffer, first));
    if (!match) continue;
    let text = match[1].trim();
    if (!text || /^[/!]/.test(text)) return;
    let end = first;
    while (end + 1 < editor) {
      const next = lineAt(buffer, end + 1);
      if (!/^  \S/.test(next)) break;
      const previous = lineAt(buffer, end);
      text += (previous.endsWith(" ") ? " " : "\n") + next.slice(2).trimEnd();
      end++;
    }
    return { text, first, end };
  }
}

export function responsePreview(buffer, agent, row, stop = buffer.length) {
  const parts = [];
  let length = 0;
  for (let i = row + 1; i < Math.min(stop, row + 80); i++) {
    const line = buffer.getLine(i);
    if (!line || (line.isWrapped && !parts.length)) continue;
    const text = lineAt(buffer, i).trimStart();
    if (agent === "codex" && /^(?:Worked for |Working \(|← for agents)/.test(text)) break;
    if (line.isWrapped) {
      parts[parts.length - 1] += text;
      length += text.length;
      if (length >= 360) break;
      continue;
    }
    if (prefix(text, agent)) break;
    if (!text || /^[─━╭╮╯╰│\s]+$/.test(text)) continue;
    if (!isShell(agent) && /^(?:Context \d+%|5h \d+%|weekly \d+%|\? for |esc to interrupt|[✻✽✶✢✳·⠁-⣿])/i.test(text)) continue;
    parts.push(text.replace(/^[●•]\s+/, ""));
    length += text.length;
    if (length >= 360) break;
  }
  return parts.join(" ").slice(0, 360);
}

function savedTurns(key) {
  if (!key) return [];
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!Array.isArray(saved)) return [];
    return saved.slice(-LIMIT).filter(item => typeof item?.text === "string" && item.text.trim())
      .map(item => ({
        text: item.text.slice(0, MAX_TEXT),
        reply: typeof item.reply === "string" ? item.reply.slice(0, 500) : "",
        marked: item.marked === true,
      }));
  } catch { return []; }
}

function historyKey(session) {
  return isShell(session.agent) ? null : "prompts:" + session.resumeId;
}

export function clearPromptHistory(session) {
  const key = historyKey(session);
  if (key) {
    try { localStorage.removeItem(key); } catch { /* almacenamiento no disponible */ }
  }
}

export function createPromptHistory(session, host, palette) {
  const { term, agent } = session;
  const turns = savedTurns(historyKey(session));
  let current;
  let pendingRow;
  let provisional;
  let previewed;
  let selected;
  let hideTimer;
  let responseTimer;
  let echoTimer;
  let codexSubmission;

  function persist() {
    const key = historyKey(session);
    if (!key) return;
    // Priorizar los marcados al recortar, pero conservar el orden cronológico.
    let budget = 120000;
    const keep = new Set();
    for (const turn of turns.toReversed().sort((a, b) => Number(b.marked) - Number(a.marked))) {
      const size = turn.text.length + turn.reply.length;
      if (size > budget) continue;
      budget -= size;
      keep.add(turn);
    }
    const saved = turns.filter(turn => keep.has(turn)).map(({ text, reply, marked }) => ({ text, reply, marked }));
    try { localStorage.setItem(key, JSON.stringify(saved)); } catch { /* historial en memoria */ }
  }

  const rail = document.createElement("nav");
  rail.className = "prompt-history";
  rail.innerHTML = [
    '<button type="button" class="history-search">',
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2"/></svg>',
    '</button><div class="history-ticks"></div>',
  ].join("");
  const search = rail.firstElementChild;
  const ticks = rail.lastElementChild;
  const card = document.createElement("div");
  card.className = "prompt-preview";
  card.hidden = true;
  card.innerHTML = [
    '<div class="prompt-heading">',
    '<button type="button" class="prompt-text"></button>',
    '<button type="button" class="prompt-bookmark">',
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"/></svg>',
    '</button></div><div class="prompt-reply"></div>',
    '<div class="prompt-actions"><button type="button"></button><button type="button"></button></div>',
  ].join("");
  const prompt = card.querySelector(".prompt-text");
  const bookmark = card.querySelector(".prompt-bookmark");
  const reply = card.querySelector(".prompt-reply");
  const [jump, copy] = card.querySelectorAll(".prompt-actions button");
  rail.append(card);
  host.append(rail);

  function hide() {
    clearTimeout(hideTimer);
    card.hidden = true;
    previewed?.tick.classList.remove("previewed");
    previewed = null;
  }

  function position() {
    if (!previewed) return;
    const bounds = rail.getBoundingClientRect();
    card.style.maxWidth = Math.min(innerWidth - 16, Math.max(200, innerWidth - bounds.right - 10)) + "px";
    card.style.left = Math.min(bounds.width, innerWidth - bounds.left - card.offsetWidth - 10) + "px";
    const rect = previewed.tick.getBoundingClientRect();
    const top = rect.top + rect.height / 2 - host.getBoundingClientRect().top - card.offsetHeight / 2;
    card.style.top = Math.max(0, Math.min(top, host.clientHeight - card.offsetHeight)) + "px";
  }

  function canJump(turn) {
    return turn.marker?.line >= 0 && term.buffer.active === term.buffer.normal;
  }

  function updateCard() {
    if (!previewed) return;
    prompt.textContent = previewed.text;
    reply.textContent = previewed.reply;
    bookmark.title = t(previewed.marked ? "Quitar marcador" : "Marcar prompt");
    bookmark.setAttribute("aria-label", bookmark.title);
    bookmark.setAttribute("aria-pressed", String(previewed.marked));
    copy.textContent = t("Copiar");
    jump.textContent = t("Ir al mensaje");
    jump.hidden = !canJump(previewed);
    position();
  }

  function preview(turn) {
    clearTimeout(hideTimer);
    if (turn !== previewed) {
      hide();
      previewed = turn;
      card.classList.remove("expanded");
      turn.tick.classList.add("previewed");
      card.hidden = false;
      updateCard();
    }
  }

  function go(turn) {
    if (canJump(turn)) {
      term.scrollToLine(Math.max(0, turn.marker.line - 1));
      term.focus();
      hide();
    } else {
      turn.tick.scrollIntoView({ block: "nearest" });
      preview(turn);
      card.classList.add("expanded");
      position();
      prompt.focus();
    }
  }

  function open() {
    hide();
    palette.open(t("Historial de prompts"), () => {
      const latest = turns.toReversed().sort((a, b) => Number(b.marked) - Number(a.marked));
      return latest.map(turn => ({
        key: turn.tick.id,
        label: (turn.marked ? "★ " : "") + turn.text,
        detail: turn.reply,
        action: () => go(turn),
      }));
    }, t("Buscar en esta sesión…"));
  }

  function translate() {
    rail.setAttribute("aria-label", t("Historial de prompts"));
    search.title = t("Historial de prompts") + " (Ctrl+Shift+H)";
    search.setAttribute("aria-label", search.title);
    updateCard();
  }

  search.onclick = open;
  jump.onclick = () => go(previewed);
  prompt.onclick = () => {
    card.classList.toggle("expanded");
    position();
  };
  copy.onclick = async () => {
    const turn = previewed;
    try {
      await navigator.clipboard.writeText(turn.text);
      if (turn === previewed) copy.textContent = t("Copiado");
    } catch {
      if (turn === previewed) copy.textContent = t("No se pudo copiar");
    }
  };
  bookmark.onclick = () => {
    previewed.marked = !previewed.marked;
    previewed.tick.classList.toggle("marked", previewed.marked);
    updateCard();
    persist();
  };
  rail.onpointerenter = () => clearTimeout(hideTimer);
  rail.onpointerleave = () => { hideTimer = setTimeout(hide, 180); };
  rail.onfocusout = event => {
    if (!rail.contains(event.relatedTarget) && !rail.matches(":hover")) hide();
  };
  ticks.onscroll = position;
  rail.onkeydown = event => {
    if (event.target.classList.contains("history-tick") && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "ArrowUp" ? event.target.previousElementSibling : event.target.nextElementSibling;
      next?.focus();
    }
    if (event.key === "Escape") {
      hide();
      term.focus();
    }
  };

  function highlight() {
    const buffer = term.buffer.active;
    const atBottom = buffer.viewportY === buffer.baseY;
    const active = atBottom ? turns.at(-1) : turns.findLast(turn =>
      canJump(turn) && turn.marker.line <= buffer.viewportY + 1);
    if (selected === active) return;
    selected?.tick.removeAttribute("aria-current");
    if (selected) selected.tick.tabIndex = -1;
    selected = active;
    selected?.tick.setAttribute("aria-current", "true");
    if (selected) selected.tick.tabIndex = 0;
  }

  function mount(turn) {
    const tick = document.createElement("button");
    turn.tick = tick;
    tick.id = crypto.randomUUID();
    tick.type = "button";
    tick.tabIndex = -1;
    tick.className = "history-tick";
    tick.classList.toggle("marked", turn.marked);
    tick.setAttribute("aria-label", turn.text.slice(0, 120));
    tick.onpointerenter = tick.onfocus = () => preview(turn);
    tick.onclick = () => go(turn);
    ticks.append(tick);
  }

  function anchor(turn, row) {
    const buffer = term.buffer.active;
    if (buffer !== term.buffer.normal || row == null) return;
    turn.marker?.dispose();
    turn.marker = term.registerMarker(row - buffer.baseY - buffer.cursorY);
  }

  function add(text, row) {
    if (!text?.trim()) return;
    if (turns.length >= LIMIT) {
      const oldest = turns.find(turn => !turn.marked) ?? turns[0];
      if (oldest === previewed) hide();
      oldest.marker?.dispose();
      oldest.tick.remove();
      turns.splice(turns.indexOf(oldest), 1);
    }
    current = { text: text.trim().slice(0, MAX_TEXT), reply: "", marked: false };
    turns.push(current);
    anchor(current, row);
    mount(current);
    ticks.scrollTop = ticks.scrollHeight;
    highlight();
    persist();
  }

  function submit() {
    clearTimeout(echoTimer);
    clearTimeout(responseTimer);
    if (!session.hooked) finish();
    const buffer = term.buffer.active;
    const visible = visiblePrompt(term, agent);
    const row = visible?.first ?? buffer.baseY + buffer.cursorY;
    if (agent === "codex") {
      const previous = lastCodexPrompt(buffer);
      if (visible) recordVisible(visible);
      codexSubmission = { previous, turn: visible ? current : null };
      echoTimer = setTimeout(() => { codexSubmission = null; }, 3000);
      return;
    }
    if (agent === "claude") {
      pendingRow = row;
      provisional = null;
      if (session.hooked) return;
    }
    if (visible) return recordVisible(visible);
    // Al pegar y enviar enseguida, ConPTY puede pintar el texto después
    // de Enter. Sólo aceptar una nueva línea visible en la fila enviada.
    const before = lineAt(buffer, row);
    if (!prefix(before, agent)) return;
    echoTimer = setTimeout(() => {
      if (buffer !== term.buffer.active || lineAt(buffer, row) === before) return;
      if (buffer.baseY + buffer.cursorY === row) return;
      const echoed = visiblePrompt(term, agent, row);
      if (echoed) recordVisible(echoed);
    }, 150);
  }

  function recordVisible(visible) {
    add(visible.text, visible.first);
    if (agent === "claude") provisional = current;
    current.extraLines = visible.end - visible.first;
    // Un comando corto puede terminar sin que el monitor detecte actividad.
    responseTimer = setTimeout(finish, 750);
  }

  function syncCodex() {
    if (!codexSubmission) return;
    const { previous, turn } = codexSubmission;
    const sent = lastCodexPrompt(term.buffer.active);
    if (!sent || (previous && sent.first === previous.first && sent.text === previous.text)) return;
    codexSubmission = null;
    clearTimeout(echoTimer);
    if (!turn) return recordVisible(sent);
    anchor(turn, sent.first);
    turn.extraLines = sent.end - sent.first;
    updatePrompt(turn, sent.text);
  }

  function updatePrompt(turn, text) {
    if (turn.text === text) return;
    turn.text = text.slice(0, MAX_TEXT);
    turn.tick.setAttribute("aria-label", turn.text.slice(0, 120));
    if (previewed === turn) updateCard();
    persist();
  }

  function confirmed(text) {
    clearTimeout(echoTimer);
    clearTimeout(responseTimer);
    const buffer = term.buffer.active;
    const row = pendingRow ?? buffer.baseY + buffer.cursorY;
    pendingRow = null;
    if (!text?.trim()) {
      provisional = null;
      return;
    }
    const location = locatePrompt(buffer, agent, text, row);
    // UserPromptSubmit puede ser el primer hook de la sesión.
    if (provisional) {
      anchor(provisional, location);
      updatePrompt(provisional, text.trim());
      provisional = null;
    } else {
      add(text, location ?? row);
    }
  }

  function finish(message) {
    syncCodex();
    if (!current) return;
    const buffer = term.buffer.active;
    const row = locatePrompt(buffer, agent, current.text, current.marker?.line ?? buffer.baseY + buffer.cursorY);
    if (row != null && row !== current.marker?.line) anchor(current, row);
    const response = message?.trim() || (row != null && responsePreview(buffer, agent, row + (current.extraLines ?? 0)));
    if (!response || response === current.reply) return;
    current.reply = response;
    if (previewed === current) updateCard();
    persist();
  }

  function reset() {
    codexSubmission = null;
    clearTimeout(echoTimer);
    clearTimeout(responseTimer);
    hide();
    for (const turn of turns) turn.marker?.dispose();
    turns.length = 0;
    ticks.replaceChildren();
    current = pendingRow = provisional = selected = null;
    clearPromptHistory(session);
  }

  translate();
  turns.forEach(mount);
  ticks.scrollTop = ticks.scrollHeight;
  highlight();
  term.onScroll(highlight);
  if (agent === "codex") term.onWriteParsed(syncCodex);
  term.onResize(hide);
  return { submit, confirmed, finish, open, translate, hide, reset };
}
