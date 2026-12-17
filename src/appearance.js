const DARK_TERM = {
  background: "#0f1115",
  foreground: "#d7dae0",
  cursor: "#d7dae0",
  selectionBackground: "#3a4660",
  black: "#1b1e25", red: "#e06c75", green: "#98c379", yellow: "#e5c07b",
  blue: "#61afef", magenta: "#c678dd", cyan: "#56b6c2", white: "#abb2bf",
  brightBlack: "#5c6370", brightRed: "#f0838c", brightGreen: "#a9d68b", brightYellow: "#f0d290",
  brightBlue: "#7dc0ff", brightMagenta: "#d795ea", brightCyan: "#6fd0db", brightWhite: "#ffffff",
};

const LIGHT_TERM = {
  background: "#ffffff",
  foreground: "#24292f",
  cursor: "#24292f",
  cursorAccent: "#ffffff",
  selectionBackground: "#b6d4fe",
  black: "#24292f", red: "#cf222e", green: "#116329", yellow: "#9a6700",
  blue: "#0969da", magenta: "#8250df", cyan: "#1b7c83", white: "#6e7781",
  brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#7d4e00",
  brightBlue: "#218bff", brightMagenta: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f",
};

const TERM_THEMES = { dark: DARK_TERM, light: LIGHT_TERM };

export const fields = {
  ui: { bg: "Fondo", panel: "Paneles", text: "Texto", muted: "Texto secundario", accent: "Acento" },
  terminal: { background: "Fondo", foreground: "Texto", cursor: "Cursor", selectionBackground: "Selección" },
};
const ui = {
  dark: { bg:"#0f1115", panel:"#16181d", text:"#e3e6ec", muted:"#8b92a1", accent:"#6ea8fe",
    "panel-2":"#1d2027", "panel-3":"#262a33", line:"#2a2e38", "on-accent":"#0b1220",
    attention:"#f5a524", urgent:"#f0616d", ok:"#3fb68b", idle:"#4a5060", error:"#ff8892" },
  light: { bg:"#ffffff", panel:"#f3f4f7", text:"#1c1f26", muted:"#5f6878", accent:"#2563d8",
    "panel-2":"#e8eaef", "panel-3":"#dcdfe6", line:"#cdd1da", "on-accent":"#ffffff",
    attention:"#b35c00", urgent:"#c62f3b", ok:"#3fb68b", idle:"#a3a9b6", error:"#a51c30" },
};
export const hex = /^#[0-9a-f]{6}$/i;
const modes = ["system","light","dark"];
export const defaults = () => ({version:1, mode:"system", light:{}, dark:{}});
export const effective = (mode,dark) => mode === "system" ? (dark ? "dark" : "light") : mode;
const key = "appearance.v1";
export function readAppearance(storage) {
  const value = defaults();
  try {
    storage ??= window.localStorage;
    const legacy = storage.getItem("theme");
    if (modes.includes(legacy)) value.mode = legacy;
    const raw = storage.getItem(key);
    if (raw === null) return {value,raw};
    const data = JSON.parse(raw);
    if (data?.version > 1) return {value,future:true};
    const object = x => x && typeof x === "object" && !Array.isArray(x);
    if (data.version !== 1 || !modes.includes(data.mode)) throw Error();
    for (const variant of ["dark","light"]) {
      const colors = data[variant];
      if (!object(colors)) throw Error();
      for (const [section, entries] of Object.entries(colors)) {
        if (!Object.hasOwn(fields,section) || !object(entries)) throw Error();
        for (const [name,color] of Object.entries(entries)) {
          if (!Object.hasOwn(fields[section],name) || typeof color !== "string" || !hex.test(color)) throw Error();
        }
      }
      if (issues(variant,colors).errors.length) throw Error();
    }
    return {value:data,raw};
  } catch { return {value, damaged:true}; }
}
export function persist(value, storage=window.localStorage) {
  storage.setItem(key, JSON.stringify(value));
  try { storage.setItem("theme",value.mode); return true; } catch { return false; }
}
const channels = color => color.slice(1).match(/../g).map(x=>parseInt(x,16));
function luminance(color) {
  return channels(color).reduce((sum,n,i)=>{
    const v=n/255;
    return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  },.05);
}
export function contrast(a,b) {
  const ratio=luminance(a)/luminance(b);
  return Math.max(ratio,1/ratio);
}
function mix(a,b,t) {
  const target=channels(b);
  return "#"+channels(a).map((n,i)=>Math.round(n+(target[i]-n)*t).toString(16).padStart(2,"0")).join("");
}
const ink = bg => contrast(bg,"#ffffff") > contrast(bg,"#000000") ? "#ffffff" : "#000000";
export function palette(variant, overrides={}) {
  const base=ui[variant], colors={...base,...overrides.ui};
  if (colors.panel!==base.panel) {
    colors["panel-2"]=mix(colors.panel,colors.text,.04);
    colors["panel-3"]=mix(colors.panel,colors.text,.08);
    colors.line=mix(colors.panel,colors.text,.22);
  }
  if (colors.accent!==base.accent) colors["on-accent"]=ink(colors.accent);
  // Mantener visibles los estados reservados cuando cambia su superficie.
  if (colors.panel!==base.panel || colors.bg!==base.bg) {
    for (const role of ["attention","urgent","error","ok"]) {
      for (let step=1; step<=10; step++) {
        if ([colors.bg,colors.panel,colors["panel-3"]].every(bg=>contrast(colors[role],bg)>=4.5)) break;
        colors[role]=mix(base[role],ink(colors.panel),step/10);
      }
    }
  }
  const terminal={...TERM_THEMES[variant],...overrides.terminal};
  if (overrides.terminal?.cursor) terminal.cursorAccent=ink(terminal.cursor);
  return {ui:colors,terminal};
}
export function issues(variant, overrides) {
  const {ui:c,terminal:t}=palette(variant,overrides);
  const errors=[], warnings=[];
  function check(id,label,a,b,min=4.5) {
    const ratio=contrast(a,b);
    if (ratio<min) errors.push({id,message:label+" · "+ratio.toFixed(2)+" a 1. Mínimo "+min+". Probá "+ink(b)+"."});
  }
  for (const name of ["text","muted","accent"]) {
    for (const [surface,label] of [["bg","fondo"],["panel","panel"],["panel-3","selección"]]) {
      const base=ui[variant];
      if (contrast(c[name],c[surface]) < Math.min(4.5,contrast(base[name],base[surface]))) {
        check("ui-"+name,fields.ui[name]+" sobre "+label,c[name],c[surface]);
      }
    }
  }
  if (c.bg!==ui[variant].bg || c.panel!==ui[variant].panel) {
    check("ui-panel","Aviso de atención",c.attention,mix(c.panel,c.attention,.12),3);
    check("ui-bg","Error sobre fondo",c.error,c.bg);
  }
  check("terminal-foreground","Texto de terminal",t.foreground,t.background);
  check("terminal-selectionBackground","Texto seleccionado",t.foreground,t.selectionBackground);
  check("terminal-cursor","Cursor sobre fondo",t.cursor,t.background,3);
  if (overrides.terminal?.background) {
    const ansi=Object.keys(t).filter(k=>/^(bright|black|red|green|yellow|blue|magenta|cyan|white)/.test(k)
      && contrast(t[k],t.background)<4.5);
    if (ansi.length) warnings.push("ANSI con bajo contraste: "+ansi.join(", "));
  }
  return {errors,warnings};
}
export function paint(element,variant,overrides) {
  const p=palette(variant,overrides);
  element.dataset.theme=variant;
  element.style.colorScheme=variant;
  for (const [name,color] of Object.entries(p.ui)) element.style.setProperty("--"+name,color);
  element.style.setProperty("--term-bg",p.terminal.background);
  return p.terminal;
}
export function boot() {
  const {value}=readAppearance();
  const variant=effective(value.mode,matchMedia("(prefers-color-scheme: dark)").matches);
  paint(document.documentElement,variant,value[variant]);
}
