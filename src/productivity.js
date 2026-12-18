import { t } from "./i18n.js";
import { SearchAddon } from "@xterm/addon-search";

// Solo seguimos texto simple hasta el primer envío. Ante ediciones ambiguas,
// descartamos esa línea para evitar un título que no coincida con el prompt.
export function trackTitle(session, data) {
  if (!session.autoName || session.renaming || session.paused) return false;
  if (data.startsWith("\x1b[200~")) {
    session.draft = ((session.draft ?? "") + data.slice(6, -6)).slice(0, 120);
    return false;
  }
  if (data === "\x1b\r") data = " ";
  if (data.startsWith("\x1b") && data.length > 1) {
    if (/^\x1b\[[ABCDHF]/.test(data)) session.skipTitle = true;
    return false;
  }
  for (const char of data) {
    if (char === "\r" || char === "\n" || char === "\x03" || char === "\x15") {
      const title = (session.draft ?? "").trim().replace(/\s+/g, " ");
      session.draft = "";
      const skip = session.skipTitle;
      session.skipTitle = false;
      if (skip || !/[\r\n]/.test(char) || title.length < 3 || /^[/!]/.test(title)) continue;
      session.name = Array.from(title).slice(0, 60).join("");
      session.autoName = false;
      return true;
    }
    if (char === "\x7f" || char === "\b") {
      session.draft = Array.from(session.draft ?? "").slice(0, -1).join("");
    } else if (char < " ") {
      session.skipTitle = true;
    } else if ((session.draft ?? "").length < 120) {
      session.draft = (session.draft ?? "") + char;
    }
  }
  return false;
}

export function createFinder(bar) {
  const field = bar.querySelector("input");
  const status = bar.querySelector("span");
  const [previous, next, dismiss] = bar.querySelectorAll("button");
  let session;
  function search(backward = false, incremental = false) {
    const query = field.value;
    status.textContent = "";
    if (!query) {
      session.search.clearDecorations();
      session.term.clearSelection();
      return;
    }
    const method = backward ? "findPrevious" : "findNext";
    if (!session.search[method](query, { incremental })) status.textContent = t("Sin resultados");
  }
  function close() {
    if (!session) return;
    session.search.clearDecorations();
    bar.hidden = true;
    session = null;
  }
  function open(target) {
    if (!target?.term || target.paused) return;
    session = target;
    if (!session.search) {
      session.search = new SearchAddon();
      session.term.loadAddon(session.search);
    }
    bar.hidden = false;
    field.focus();
    field.select();
    search(false, true);
  }
  field.oninput = () => search(false, true);
  field.onkeydown = (event) => {
    if (event.key === "Enter") search(event.shiftKey);
  };
  previous.onclick = () => search(true);
  next.onclick = () => search();
  dismiss.onclick = () => {
    session.term.focus();
    close();
  };
  return { open, close };
}

export function createPalette(dialog) {
  const field = dialog.querySelector("input");
  const results = dialog.querySelector("#results");
  let entries;
  let selected = 0;
  function highlight(index) {
    const rows = results.children;
    if (!rows.length) return;
    rows[selected]?.classList.remove("chosen");
    selected = (index + rows.length) % rows.length;
    rows[selected].classList.add("chosen");
    rows[selected].scrollIntoView({ block: "nearest" });
  }
  function render() {
    const query = field.value.toLowerCase().trim();
    const previous = results.children[selected]?.dataset.key;
    const matches = entries().filter(({ label, detail }) =>
      [label, detail].join(" ").toLowerCase().includes(query));
    results.replaceChildren(...matches.map(({ key, label, detail, action }) => {
      const row = document.createElement("button");
      row.dataset.key = key ?? label;
      row.textContent = label;
      if (detail) {
        const info = document.createElement("small");
        info.textContent = detail;
        row.append(info);
      }
      row.onclick = () => {
        dialog.close();
        action();
      };
      return row;
    }));
    if (!matches.length) results.textContent = t("Sin resultados");
    highlight(Math.max(0, matches.findIndex(item => item.key === previous)));
  }
  field.oninput = () => {
    selected = 0;
    render();
    highlight(0);
  };
  field.onkeydown = (event) => {
    if (event.key === "Enter") results.children[selected]?.click();
    else if (event.key === "ArrowDown") highlight(selected + 1);
    else if (event.key === "ArrowUp") highlight(selected - 1);
    else return;
    event.preventDefault();
  };
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  };
  function open(title, source, placeholder = t("Filtrar…")) {
    entries = source;
    dialog.querySelector("h2").textContent = title;
    field.placeholder = placeholder;
    field.value = "";
    dialog.showModal();
    field.focus();
    render();
    highlight(0);
  }
  return { open, render };
}
