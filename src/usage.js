// Configuración exclusiva del proceso interactivo. No escribe en config.toml.
export function codexArgs(args) {
  // Las marcas de xterm sólo sobreviven en el buffer normal.
  const options = [];
  if (!/(?:^|\s)--no-alt-screen(?:\s|$)/.test(args) && !args.includes("tui.alternate_screen")) {
    options.push("--no-alt-screen");
  }
  if (!args.includes("tui.status_line")) {
    options.push("-c tui.status_line=['context-used','five-hour-limit','weekly-limit']");
  }
  return [...options, args].join(" ").trim();
}

const percentage = n => Number.isFinite(n) && n >= 0 && n <= 100;

// Sólo el pie de la pantalla actual. No leer el historial, el prompt ni los
// avisos del tipo "weekly limit: ...". En columnas angostas el pie se divide.
export function codexUsage(term) {
  const buffer = term.buffer.active;
  const lines = [];
  for (let y = Math.max(0, term.rows - 5); y < term.rows; y++) {
    const line = buffer.getLine(buffer.baseY + y);
    lines.push(line?.translateToString(true, 0, term.cols).trim() ?? "");
  }
  for (let i = 0; i < lines.length; i++) {
    if (!/^(Context|5h|weekly) /i.test(lines[i])) continue;
    for (let end = lines.length; end > i; end--) {
      const text = lines.slice(i, end).join(" ").trim().replace(/\s+/g, " ");
      const usage = parseFooter(text);
      if (usage) return usage;
    }
  }
  return null;
}

function parseFooter(text) {
  const usage = { context: null, fiveHour: null, sevenDay: null };
  for (const field of text.split(" · ")) {
    const match = /^(Context|5h|weekly) (\d{1,3})% (used|left)$/i.exec(field);
    if (!match || !percentage(Number(match[2]))) return null;
    const key = match[1].toLowerCase();
    if (key === "context" && match[3] === "used") usage.context = Number(match[2]);
    else if (key !== "context" && match[3] === "left") {
      usage[key === "5h" ? "fiveHour" : "sevenDay"] = { used: 100 - Number(match[2]) };
    } else return null;
  }
  return usage.fiveHour || usage.sevenDay ? usage : null;
}

// Los límites pertenecen al informe de esta pestaña, nunca al último agente
// que publicó datos. Si faltan las dos ventanas no se muestra el bloque.
export function currentUsage(agent, report, now = Date.now()) {
  if (!report || (agent !== "claude" && agent !== "codex")) return null;
  function validWindow(w) {
    if (!percentage(w?.used)) return null;
    if (agent === "claude" && !(Number.isFinite(w.resetsAt) && w.resetsAt * 1000 > now)) return null;
    return w;
  }
  const fiveHour = validWindow(report.fiveHour);
  const sevenDay = validWindow(report.sevenDay);
  if (!fiveHour && !sevenDay) return null;
  return { context: percentage(report.context) ? report.context : null, fiveHour, sevenDay };
}
