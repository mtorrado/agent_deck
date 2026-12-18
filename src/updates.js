import { language, t } from "./i18n.js";
export const cliNames = { claude: "Claude Code", codex: "Codex" };

export function verification(info, target, code) {
  if (code !== 0) return t("La actualización terminó con error. Revisá la salida anterior.");
  if (!info?.installed) return t("No se pudo verificar la versión instalada.");
  const current = info.installed.split(".").map(Number);
  const required = target.split(".").map(Number);
  for (let i = 0; i < Math.max(current.length, required.length); i++) {
    const diff = (current[i] || 0) - (required[i] || 0);
    if (diff < 0) return language === "en" ? `Version ${info.installed} is still installed. Expected ${target}.` : `Sigue instalada la versión ${info.installed}. Se esperaba ${target}.`;
    if (diff > 0) break;
  }
  return language === "en" ? `Version ${info.installed} verified. New sessions will use this version.` : `Versión ${info.installed} verificada. Las nuevas sesiones usarán esta versión.`;
}

export function createUpdater({ h, store, versions, installed, busy, launch, windows }) {
  const dialog = document.querySelector("#update-dialog");
  const list = dialog.querySelector("#update-list");
  const submit = dialog.querySelector("[type=submit]");
  const later = dialog.querySelector("#update-later");
  const selected = () => [...list.querySelectorAll("input:checked:not(:disabled)")];
  const sync = () => { submit.disabled = !selected().length; };
  let request = 0;
  const skipKey = cli => cli + "UpdateSkip";

  function row({ cli, info }) {
    const item = h("div", { className: "update-item" });
    const title = h("strong", { textContent: cliNames[cli] });
    const state = busy(cli);
    if (state.updating || !info?.installed || !info.latest || !info.updateAvailable) {
      const status = state.updating ? t("Actualización en curso") : !info?.installed || !info.latest
        ? t("No se pudo comprobar la versión") : language === "en" ? `Up to date · ${info.installed}` : `Al día · ${info.installed}`;
      item.append(title, h("p", { textContent: status }));
      return item;
    }
    const blocked = !info.command || (windows && state.running);
    const input = h("input", { type: "checkbox", value: cli, disabled: blocked, checked: !blocked });
    input.dataset.target = info.latest;
    input.onchange = sync;
    const skip = h("button", { type: "button", className: "btn", textContent: t("Omitir esta versión") });
    skip.onclick = () => {
      store.set(skipKey(cli), info.latest);
      item.remove();
      sync();
      if (!list.children.length) dialog.close();
    };
    const label = h("label", {}, input, title, `${info.installed} → ${info.latest}`);
    item.append(h("div", { className: "update-head" }, label, skip));
    if (info.command) item.append(h("code", { textContent: info.command }));
    if (blocked) {
      item.append(h("p", { className: "update-warn", textContent: !info.command
        ? t("Usá el instalador original para actualizar este CLI.")
        : t("Cerrá las sesiones de este CLI en Windows y volvé a buscar actualizaciones.") }));
    }
    return item;
  }

  function check(manual = false) {
    if (dialog.open) return;
    // Una consulta manual tiene prioridad sobre la comprobación de inicio.
    const current = ++request;
    const ids = Object.keys(cliNames).filter(installed);
    if (!ids.length && !manual) return;
    if (manual) {
      list.textContent = t("Buscando actualizaciones…");
      submit.disabled = true;
      dialog.showModal();
      later.focus();
    }
    return Promise.all(ids.map(async cli => ({
      cli, info: await versions(cli, manual).catch(() => null),
    }))).then(results => {
      if (current !== request) return;
      const offers = results.filter(({cli, info}) => manual ||
        (info?.updateAvailable && !busy(cli).updating && store.get(skipKey(cli)) !== info.latest));
      if (!manual && !offers.length) return;
      function show() {
        if (current !== request || (manual && !dialog.open)) return;
        const other = document.querySelector("dialog[open]:not(#update-dialog)");
        if (other) {
          other.addEventListener("close", show, { once: true });
          return;
        }
        list.replaceChildren(...offers.map(row));
        if (!ids.length) list.textContent = t("No se detectó Claude Code ni Codex.");
        sync();
        if (!dialog.open) dialog.showModal();
        later.focus();
      }
      show();
    });
  }

  later.onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const tasks = selected();
    if (!tasks.length) return;
    dialog.close();
    for (const input of tasks) {
      const cli = input.value;
      const state = busy(cli);
      if (!state.updating && !(windows && state.running)) launch(cli, input.dataset.target);
    }
  };
  return check;
}
