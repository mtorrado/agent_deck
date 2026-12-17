import test from "node:test";
import assert from "node:assert/strict";
import { readAppearance, persist, palette, defaults, effective, issues, contrast, paint } from "./appearance.js";

function memory() {
  const map = new Map();
  return { getItem:k=>map.get(k)??null, setItem:(k,v)=>map.set(k,v) };
}
test("legacy and system mode",()=>{
  const s=memory();
  for (const mode of ["dark","light","system","bad"]) {
    s.setItem("theme",mode);
    assert.equal(readAppearance(s).value.mode,mode==="bad"?"system":mode);
    assert.equal(s.getItem("appearance.v1"),null);
  }
  assert.equal(effective("system",true),"dark");
  assert.equal(effective("system",false),"light");
  assert.equal(effective("light",true),"light");
});
test("separate overrides survive restart and reset",()=>{
  const s=memory(), data=defaults();
  data.dark={ui:{accent:"#C4B5FD"},terminal:{background:"#101218"}};
  data.light={ui:{accent:"#653199"}};
  persist(data,s);
  assert.deepEqual(readAppearance(s).value,data);
  data.dark={};
  persist(data,s);
  assert.deepEqual(readAppearance(s).value,data);
  assert.equal(palette("dark").terminal.background,"#0f1115");
});
test("contrast, ANSI warning and defaults",()=>{
  assert.equal(contrast("#ffffff","#000000"),21);
  for(const mode of ["light","dark"]) assert.deepEqual(issues(mode,{}).errors,[]);
  assert.ok(issues("dark",{ui:{accent:"#16181d"}}).errors.length);
  assert.ok(issues("light",{terminal:{cursor:"#ffffff"}}).errors.length);
  assert.ok(issues("dark",{terminal:{background:"#111111"}}).warnings.length);
});
test("invalid and future data",()=>{
  const s=memory();
  for(const raw of ["{",JSON.stringify({...defaults(),dark:{ui:{text:"url(test)"}}}),JSON.stringify({...defaults(),light:{terminal:{foreground:"#ffffff"}}})]){
    s.setItem("appearance.v1",raw);
    assert.ok(readAppearance(s).damaged);
    assert.equal(s.getItem("appearance.v1"),raw);
  }
  s.setItem("appearance.v1",'{"version":2}');
  assert.ok(readAppearance(s).future);
  assert.throws(()=>persist(defaults(),{setItem(){throw Error("quota");}}));
});
test("applying another palette clears prior UI and terminal colors",()=>{
  const props={};
  const root={dataset:{},style:{setProperty:(k,v)=>props[k]=v}};
  paint(root,"dark",{ui:{panel:"#191919"},terminal:{background:"#101010"}});
  assert.equal(props["--term-bg"],"#101010");
  const t=paint(root,"light",{});
  assert.equal(props["--panel"],"#f3f4f7");
  assert.equal(props["--term-bg"],t.background);
  assert.equal(t.background,"#ffffff");
});

import { presets, selectedPreset } from "./presets.js";

test("all six presets save, reload and pass contrast validation", () => {
  const storage = memory();
  for (const [i, light] of presets.entries()) {
    for (const [j, dark] of presets.entries()) {
      const value = { ...defaults(), light: light.light, dark: dark.dark };
      persist(value, storage);
      const loaded = readAppearance(storage);
      assert.deepEqual(loaded.value, value);
      assert.equal(loaded.damaged, undefined);
      assert.equal(selectedPreset("light", loaded.value.light), i);
      assert.equal(selectedPreset("dark", loaded.value.dark), j);
    }
  }
});

test("custom colors are not mistaken for a preset", () => {
  assert.equal(selectedPreset("dark", { ui: { accent: "#C4B5FD" } }), -1);
});
