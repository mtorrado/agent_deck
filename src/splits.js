import { t } from "./i18n.js";
// Cada división conserva su proporción dentro del panel que la contiene.
// Las hojas son identificadores de sesión (índices al guardar el espacio).
export function mapPanels(node, visit) {
  if (node == null) return null;
  if (typeof node !== "object") return visit(node);
  const first = mapPanels(node.first, visit);
  const second = mapPanels(node.second, visit);
  if (first == null || second == null) return first ?? second;
  const ratio = node.ratio > 0 && node.ratio < 1 ? Number(node.ratio) : 0.5;
  return { axis: node.axis === "y" ? "y" : "x", ratio, first, second };
}

export function fromColumns(ids, weights, axis = "x") {
  let root = ids[0];
  let width = weights[0];
  for (let i = 1; i < ids.length; i++) {
    const total = width + weights[i];
    root = { axis, ratio: width / total, first: root, second: ids[i] };
    width = total;
  }
  return root;
}

// Dos filas apiladas pueden compartir las mismas columnas y viceversa.
function trackCount(node, axis) {
  if (typeof node !== "object") return 1;
  const first = trackCount(node.first, axis);
  const second = trackCount(node.second, axis);
  return node.axis === axis ? first + second : Math.max(first, second);
}

function isCell(bounds) {
  return bounds.width < 100 && bounds.height < 100;
}

// Buscar una fila (o columna) que atraviese el área y tenga menos paneles
// que sus vecinas. Las medidas reales incluyen los ajustes de los divisores.
function incompleteBand(panels, anchor, axis) {
  const horizontal = axis === "x";
  const start = horizontal ? "left" : "top";
  const size = horizontal ? "width" : "height";
  const cross = horizontal ? "top" : "left";
  const depth = horizontal ? "height" : "width";
  const target = panels.get(anchor);
  const entries = [...panels].sort((a, b) => a[1][start] - b[1][start]);
  const band = entries.filter(([, rect]) =>
    Math.abs(rect[cross] - target[cross]) < 0.001 && Math.abs(rect[depth] - target[depth]) < 0.001);
  if (Math.abs(band.reduce((total, [, rect]) => total + rect[size], 0) - 100) > 0.001) return null;

  // Una línea por cada franja vecina, incluso si el árbol se armó por columnas.
  const boundaries = [...new Set(entries.map(([, rect]) => rect[cross]))].sort((a, b) => a - b);
  let template = [];
  let distance = Infinity;
  for (let i = 0; i < boundaries.length; i++) {
    const line = (boundaries[i] + (boundaries[i + 1] ?? 100)) / 2;
    const tracks = entries.filter(([, rect]) => rect[cross] <= line && line < rect[cross] + rect[depth]);
    const gap = Math.abs(line - target[cross] - target[depth] / 2);
    if (tracks.length > template.length || (tracks.length === template.length && gap < distance)) {
      template = tracks;
      distance = gap;
    }
  }
  if (template.length <= band.length) return null;
  const ids = band.map(([id]) => id);
  // Hasta completar la franja, repartir el espacio entre los paneles presentes.
  const weights = template.length === ids.length + 1
    ? template.map(([, rect]) => rect[size])
    : Array(ids.length + 1).fill(1);
  return { ids, weights };
}

export function splitPanel(root, id, { anchor, axis, before, fullSpan, band }) {
  const remaining = mapPanels(root, current => current === id ? null : current);
  if (band && !band.ids.includes(id)) {
    const ids = [...band.ids];
    ids.splice(ids.indexOf(anchor) + (before ? 0 : 1), 0, id);
    const replacement = fromColumns(ids, band.weights, axis);
    return mapPanels(remaining, current => {
      if (current === band.ids[0]) return replacement;
      return band.ids.includes(current) ? null : current;
    });
  }
  if (fullSpan ?? isCell(measurePanels(root).panels.get(anchor))) {
    const share = 1 / (trackCount(remaining, axis) + 1);
    return before
      ? { axis, ratio: share, first: id, second: remaining }
      : { axis, ratio: 1 - share, first: remaining, second: id };
  }
  return mapPanels(remaining, current => {
    if (current !== anchor) return current;
    return { axis, ratio: 0.5, first: before ? id : anchor, second: before ? anchor : id };
  });
}

export function measurePanels(root) {
  const panels = new Map();
  const handles = [];
  function measure(node, left, top, width, height) {
    if (typeof node !== "object") {
      panels.set(node, { left, top, width, height });
      return;
    }
    const horizontal = node.axis === "y";
    const firstWidth = horizontal ? width : width * node.ratio;
    const firstHeight = horizontal ? height * node.ratio : height;
    handles.push({ node, left, top, width, height });
    measure(node.first, left, top, firstWidth, firstHeight);
    if (horizontal) measure(node.second, left, top + firstHeight, width, height - firstHeight);
    else measure(node.second, left + firstWidth, top, width - firstWidth, height);
  }
  measure(root, 0, 0, 100, 100);
  return { panels, handles };
}

export function panelTarget(root, area, x, y) {
  if (!root || x < area.left || x >= area.right || y < area.top || y >= area.bottom) return null;
  const { panels } = measurePanels(root);
  for (const [anchor, bounds] of panels) {
    const left = area.left + bounds.left * area.width / 100;
    const top = area.top + bounds.top * area.height / 100;
    const width = bounds.width * area.width / 100;
    const height = bounds.height * area.height / 100;
    const u = (x - left) / width;
    const v = (y - top) / height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
    const dx = Math.min(u, 1 - u);
    const dy = Math.min(v, 1 - v);
    const box = { left, top, width, height };
    if (Math.min(dx, dy) > 0.32) return { anchor, box };
    const axis = dx <= dy ? "x" : "y";
    const before = (axis === "x" ? u : v) < 0.5;
    // Reservar el borde exterior para ampliar todo el espacio, incluso
    // cuando el lateral interior ofrece completar una fila o columna.
    const edge = axis === "x" ? Math.min(x - area.left, area.right - x)
      : Math.min(y - area.top, area.bottom - y);
    const outer = edge < 12 && panels.size > 1;
    const band = outer ? null : incompleteBand(panels, anchor, axis);
    const fullSpan = !band && (outer || isCell(bounds));
    const placement = { anchor, axis, before, fullSpan, band };
    const preview = Symbol("preview");
    const next = splitPanel(root, preview, placement);
    const dest = measurePanels(next).panels.get(preview);
    const direction = axis === "x" ? (before ? t("← Izquierda") : t("Derecha →")) : (before ? t("↑ Arriba") : t("↓ Abajo"));
    const span = axis === "x" ? t("Columna completa") : t("Fila completa");
    const cell = axis === "x" ? t("Celda de la fila") : t("Celda de la columna");
    return {
      ...placement,
      label: band ? cell + " · " + direction : fullSpan ? span + " · " + direction : direction,
      box: {
        left: area.left + dest.left * area.width / 100 + 6,
        top: area.top + dest.top * area.height / 100 + 6,
        width: dest.width * area.width / 100 - 12,
        height: dest.height * area.height / 100 - 12,
      },
    };
  }
  return null;
}
