import test from "node:test";
import assert from "node:assert/strict";
import { codexArgs, codexUsage, currentUsage } from "./usage.js";

function screen(...lines) {
  return {
    cols: 70, rows: lines.length,
    buffer: { active: { baseY: 8, getLine: row => ({
      translateToString: (_, start, end) => lines[row - 8].slice(start, end),
    }) } },
  };
}

test("Codex reports remaining allowance but used context", () => {
  const term = screen("› prompt", "", "  Context 7% used · 5h 100% left · weekly 23% left", "? for shortcuts");
  assert.deepEqual(codexUsage(term), { context: 7, fiveHour: { used: 0 }, sevenDay: { used: 77 } });
});

test("A narrow footer can wrap and omit a limit", () => {
  const term = screen("›", "", "  Context 0% used ·", "  weekly 23% left", "← for agents");
  assert.deepEqual(codexUsage(term), { context: 0, fiveHour: null, sevenDay: { used: 77 } });
  assert.deepEqual(codexUsage(screen("  5h 0% left")), { context: null, fiveHour: { used: 100 }, sevenDay: null });
});

test("An old line, warning, prompt, invalid percentage or context alone is not usage", () => {
  assert.equal(codexUsage(screen("weekly 20% left", "", "", "", "", "")), null);
  for (const text of ["⚠ weekly limit: 23% left · /status", "› weekly 23% left", "Context 0% used", "weekly 101% left", "5h 10% used"]) {
    assert.equal(codexUsage(screen(text)), null);
  }
});

test("Missing usage, expired windows and unsupported agents hide the panel", () => {
  const report = { context: 12, fiveHour: { used: 83, resetsAt: 10 }, sevenDay: { used: 43, resetsAt: 25 } };
  assert.equal(currentUsage("shell", report, 0), null);
  assert.equal(currentUsage("codex", null), null);
  assert.equal(currentUsage("codex", { context: 2 }), null);
  assert.equal(currentUsage("claude", report, 25000), null);
  assert.deepEqual(currentUsage("claude", report, 15000), { ...report, fiveHour: null });
  assert.equal(currentUsage("claude", { sevenDay: { used: 33 } }), null);
});

test("CLI overrides take precedence and resume arguments survive", () => {
  const explicit = "-c tui.status_line=[]";
  assert.equal(codexArgs(explicit), "--no-alt-screen " + explicit);
  assert.equal(codexArgs("--no-alt-screen " + explicit), "--no-alt-screen " + explicit);
  assert.ok(!codexArgs("-c tui.alternate_screen=always").includes("--no-alt-screen"));
  assert.ok(codexArgs("resume abcd").endsWith(" resume abcd"));
});
