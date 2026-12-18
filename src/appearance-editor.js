import { effective, paint } from "./appearance.js";
import { language, setLanguage, translateMarkup, t } from "./i18n.js";
import { presets, selectedPreset } from "./presets.js";

export function editAppearance(saved, system, save) {
  let value = saved;
  const dialog = document.createElement("dialog");
  dialog.id = "appearance";
  dialog.setAttribute("aria-labelledby", "appearance-title");
  dialog.innerHTML = `
    <div class="ap-row">
      <h2 id="appearance-title">Configuración</h2>
      <button class="head-btn" aria-label="Cerrar configuración">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
    <div class="ap-row ap-language">
      <label for="app-language"><strong>Idioma</strong></label>
      <select id="app-language">
        <option value="es" lang="es">Español</option>
        <option value="en" lang="en">English</option>
      </select>
    </div>
    <div class="ap-row ap-mode">
      <strong>Apariencia</strong>
      <div role="group" aria-label="Modo de apariencia">
        <label>
          <input type="radio" name="mode" value="system" aria-label="Sistema" aria-describedby="tip-system">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>
          <span id="tip-system" role="tooltip">Seguir el tema del sistema</span>
        </label>
        <label>
          <input type="radio" name="mode" value="light" aria-label="Claro" aria-describedby="tip-light">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
          <span id="tip-light" role="tooltip">Usar el tema claro</span>
        </label>
        <label>
          <input type="radio" name="mode" value="dark" aria-label="Oscuro" aria-describedby="tip-dark">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z" /></svg>
          <span id="tip-dark" role="tooltip">Usar el tema oscuro</span>
        </label>
      </div>
    </div>
    <p class="error" role="alert"></p>`;

  const error = dialog.querySelector(".error");
  const names = { light: "Claro", dark: "Oscuro" };
  function commit(next) {
    const message = save(next);
    if (!message) value = next;
    error.textContent = message || "";
    updateLabels();
  }
  for (const radio of dialog.querySelectorAll("input[name=mode]")) {
    radio.onchange = () => commit({ ...value, mode: radio.value });
  }
  function updateLabels() {
    for (const radio of dialog.querySelectorAll("input[name=mode]")) {
      radio.checked = radio.value === value.mode;
    }
    const current = effective(value.mode, system.matches);
    for (const group of dialog.querySelectorAll("fieldset")) {
      const tone = group.name;
      const selected = selectedPreset(tone, value[tone]);
      group.querySelectorAll("input").forEach((radio, i) => { radio.checked = i === selected; });
      const active = tone === current ? t(" · Activo") : "";
      const legacy = selected === -1 ? t(" · Se conserva tu paleta anterior") : "";
      group.querySelector("small").textContent = active + legacy;
    }
  }

  for (const [tone, name] of Object.entries(names)) {
    const group = document.createElement("fieldset");
    group.name = tone;
    group.innerHTML = `<legend>${name}<small></small></legend><div class="ap-options"></div>`;
    presets.forEach((preset) => {
      const card = document.createElement("label");
      card.className = "ap-card";
      card.innerHTML = `
        <span class="ap-preview" aria-hidden="true">
          <strong>Terminal</strong>
          <code><b>$</b> git status<br><b>⑂ main</b> ▏</code>
        </span>
        <span><input type="radio" name="${tone}">${preset.name}</span>`;
      const preview = card.querySelector(".ap-preview");
      const terminal = paint(preview, tone, preset[tone]);
      preview.querySelector("code").style.color = terminal.foreground;
      const radio = card.querySelector("input");
      radio.onchange = () => commit({ ...value, [tone]: preset[tone] });
      group.querySelector(".ap-options").append(card);
    });
    error.before(group);
  }
  const refresh = translateMarkup(dialog);
  const selector = dialog.querySelector("#app-language");
  selector.value = language;
  selector.onchange = () => {
    if (!setLanguage(selector.value)) {
      selector.value = language;
      error.textContent = t("No se pudo guardar el idioma.");
      return;
    }
    error.textContent = "";
    refresh();
    updateLabels();
  };
  updateLabels();
  system.addEventListener("change", updateLabels);
  dialog.querySelector(".head-btn").onclick = () => dialog.close();
  dialog.onclose = () => {
    system.removeEventListener("change", updateLabels);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
}
