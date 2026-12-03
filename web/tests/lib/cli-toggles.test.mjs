import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  DEFAULT_DISABLED_CLIS,
  decideToggle,
  isCliEnabled,
  readDisabledClis,
  setCliEnabled,
} from "../../src/lib/cli-toggles.mjs";
import {
  installedCliIds,
  keepIfInstalled,
  pickDefaultInstalled,
  pickForSaved,
  pickSoleInstalled,
  pickUsableCli,
} from "../../src/lib/cli-pick.mjs";

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "career-ops-toggles-"));
}

const TOGGLES_DIR = path.join(".career-ops-web", "cli-toggles");

test("a fresh install lists Claude Code and Codex but switches them off", () => {
  const root = tmpRoot();
  try {
    const disabled = readDisabledClis(root);
    assert.ok(disabled.has("claude"), "Claude Code must start off");
    assert.ok(disabled.has("codex"), "Codex must start off");
    assert.equal(disabled.has("cos"), false, "the engine the dashboard runs on stays on");
    assert.deepEqual([...DEFAULT_DISABLED_CLIS].sort(), ["claude", "codex"]);
    assert.equal(fs.existsSync(path.join(root, TOGGLES_DIR)), false, "reading must not create files");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a switch is one engine's own file: persisted, reversible, and isolated", () => {
  const root = tmpRoot();
  try {
    setCliEnabled(root, "claude", true);
    assert.equal(isCliEnabled(root, "claude"), true, "switching on takes effect");
    assert.equal(isCliEnabled(root, "codex"), false, "the other default stays off");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, TOGGLES_DIR, "claude.json"), "utf8")), {
      enabled: true,
    });

    setCliEnabled(root, "gemini", false);
    assert.equal(isCliEnabled(root, "claude"), true, "changing one engine leaves the others alone");
    assert.equal(isCliEnabled(root, "gemini"), false);

    setCliEnabled(root, "claude", false);
    assert.equal(isCliEnabled(root, "claude"), false, "switching off takes effect");
    assert.deepEqual([...readDisabledClis(root)].sort(), ["claude", "codex", "gemini"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("malformed override files are ignored, not trusted", () => {
  const root = tmpRoot();
  try {
    fs.mkdirSync(path.join(root, TOGGLES_DIR), { recursive: true });
    fs.writeFileSync(path.join(root, TOGGLES_DIR, "gemini.json"), "{ not json", "utf8");
    fs.writeFileSync(path.join(root, TOGGLES_DIR, "qwen.json"), JSON.stringify({ enabled: "yes" }), "utf8");
    const disabled = readDisabledClis(root);
    assert.equal(disabled.has("gemini"), false, "an unreadable file keeps that engine's default (on)");
    assert.equal(disabled.has("qwen"), false);
    assert.ok(disabled.has("claude"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an id that is not a safe file name is refused", () => {
  const root = tmpRoot();
  try {
    assert.throws(() => setCliEnabled(root, "../escape", false), /invalid engine id/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The one rule that can leave the dashboard with nothing to run on. Pure, so it
// is tested here rather than only through a live click.

test("the last usable engine cannot be switched off", () => {
  const decision = decideToggle(new Set(), "cos", false, ["cos"]);
  assert.match(decision.error, /at least one installed engine/);
});

test("switching off is allowed while another engine stays usable", () => {
  const decision = decideToggle(new Set(["claude", "codex"]), "gemini", false, ["gemini", "cos"]);
  assert.ok(decision.disabled.has("gemini"));
  assert.ok(decision.disabled.has("claude"), "other engines' state is carried through");
});

test("switching off an already-off engine is a no-op, never a refusal that turns it on", () => {
  // The old guard re-enabled the target whenever the usable set was empty, so a
  // no-op click could switch an engine ON. With nothing usable, this stays a
  // no-op rather than "restoring" something the user did not ask for.
  const decision = decideToggle(new Set(["claude"]), "claude", false, []);
  assert.deepEqual([...decision.disabled], ["claude"], "still off");
  assert.equal("error" in decision, false);
});

test("enabling is always allowed and clears the override", () => {
  const decision = decideToggle(new Set(["claude"]), "claude", true, []);
  assert.equal(decision.disabled.has("claude"), false);
});

// The switches only matter if every picker treats a switched-off engine as
// unavailable — otherwise a saved cliId (or the remembered fallback) would run
// the engine the user just turned off.

const MIXED = [
  { id: "claude", installed: true, enabled: false },
  { id: "codex", installed: true, enabled: false },
  { id: "cos", installed: true, enabled: true },
];

test("a switched-off engine is never kept or picked", () => {
  assert.equal(keepIfInstalled("claude", MIXED), null);
  assert.equal(pickDefaultInstalled(MIXED, "claude"), "cos", "the remembered engine is skipped while off");
  assert.equal(pickSoleInstalled(MIXED), "cos", "only one engine is usable, so it is the sole one");
  assert.deepEqual(installedCliIds(MIXED), ["cos"]);
});

test("pickUsableCli substitutes an engine that is switched off", () => {
  assert.deepEqual(pickUsableCli("claude", MIXED, null), { id: "cos", substitutedFrom: "claude" });
});

// The client gate must not dead-end on "No CLI configured" while engines are on:
// with Claude/Codex off by default, a saved 'claude' is the common case.

test("a saved engine that is switched off falls back to the engine Config would show", () => {
  const several = [
    { id: "claude", installed: true, enabled: false },
    { id: "cos", installed: true, enabled: true },
    { id: "gemini", installed: true, enabled: true },
  ];
  assert.deepEqual(pickForSaved("claude", several, "cos"), { id: "cos", stale: "switched-off" });
  assert.deepEqual(pickForSaved("claude", several, null), { id: "cos", stale: "switched-off" });
});

test("a missing saved engine is reported as not installed, not as switched off", () => {
  const clis = [{ id: "cos", installed: true, enabled: true }];
  assert.deepEqual(pickForSaved("gone-cli", clis, "cos"), { id: "cos", stale: "not-installed" });
});

test("nothing saved seeds the Config choice; nothing usable yields null", () => {
  assert.deepEqual(pickForSaved(null, MIXED, "cos"), { id: "cos", stale: null });
  const allOff = [{ id: "claude", installed: true, enabled: false }];
  assert.deepEqual(pickForSaved("claude", allOff, null), { id: null, stale: "switched-off" });
});

test("no usable engine means no pick, rather than a switched-off one", () => {
  const allOff = [
    { id: "claude", installed: true, enabled: false },
    { id: "cos", installed: true, enabled: false },
  ];
  assert.equal(pickDefaultInstalled(allOff, "cos"), null);
  assert.deepEqual(pickUsableCli("cos", allOff, "cos"), { id: null, substitutedFrom: null });
  assert.deepEqual(installedCliIds(allOff), []);
});

test("a payload without the field keeps the old meaning of installed", () => {
  // Older responses (and every test written before the switches) omit `enabled`.
  assert.equal(pickSoleInstalled([{ id: "codex", installed: true }]), "codex");
  assert.equal(keepIfInstalled("codex", [{ id: "codex", installed: true }]), "codex");
  assert.deepEqual(installedCliIds([{ id: "gemini", installed: true }]), ["gemini"]);
});
