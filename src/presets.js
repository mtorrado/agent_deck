// Guardamos los mismos valores que entiende appearance.v1, incluso en versiones anteriores.
function colors(bg, panel, text, muted, accent, selectionBackground) {
  return {
    ui: { bg, panel, text, muted, accent },
    terminal: { background: bg, foreground: text, cursor: accent, selectionBackground },
  };
}

export const presets = [
  { name: "AgentDeck", light: {}, dark: {} },
  {
    name: "Laguna",
    light: colors("#f6fffc", "#e3f4f0", "#103734", "#385e59", "#00675f", "#abe5db"),
    dark: colors("#071e24", "#102d32", "#ddf6ef", "#a2c6bf", "#51e0bf", "#205952"),
  },
  {
    name: "Amatista",
    light: colors("#fffaff", "#f5ecfc", "#342044", "#654f73", "#7434a3", "#e2c6fc"),
    dark: colors("#1b1426", "#2b203d", "#f5eafa", "#c8afd9", "#d1a1ff", "#583970"),
  },
];

export function selectedPreset(variant, saved) {
  return presets.findIndex(preset => ["ui", "terminal"].every(section => {
    const actual = saved[section] ?? {};
    const expected = preset[variant][section] ?? {};
    return Object.keys(actual).length === Object.keys(expected).length &&
      Object.entries(expected).every(([key, value]) => actual[key]?.toLowerCase() === value);
  }));
}
