import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { codexStreamArgs, isFatalClaudeStderr, isFatalCodexStderr, isFatalKimiStderr, kimiStreamArgs, parseClaudeEvent, parseCodexEvent, parseGrokEvent, parseKimiEvent } from "./run-cli-support.mjs";
import { installedCliIds, pickDefaultInstalled, pickUsableCli } from "./cli-pick.mjs";
import { careerOpsRoot } from "./career-ops";
import { readRememberedCli } from "./remembered-cli.mjs";
import { LAST_ENGINE_ERROR, decideToggle, isCliEnabled, readDisabledClis, setCliEnabled } from "./cli-toggles.mjs";

// Server-only (node imports). The agnostic runtimes career-ops can delegate to
// in headless mode (AGENTS.md). Install URLs from career-ops-docs.
export type CliSpec = {
  id: string;
  name: string;
  bin: string;
  run: string;
  url: string;
  /** headless invocation args for a single prompt, emitting PLAIN TEXT on stdout.
   * Every caller that reads the output itself (the `<<offer:>>`/`<<cv:>>` envelope
   * routes, the apply planners) uses this, so it must stay unstructured. */
  args: (prompt: string) => string[];
  /** Structured-output CLIs only: args for a run whose stdout the caller parses
   * with `parseEvent` — i.e. /api/run's dashboard stream, the one consumer that
   * understands events. Absent → that caller falls back to `args`.
   *
   * INVARIANT: `parseEvent` only applies to output produced by THIS argv (for
   * claude, by claude-invocation.mjs's `claudeCliArgs`, which spells its own
   * `--output-format stream-json`). Pairing one CLI's parser with a plain-text
   * invocation yields a silent stream of unparseable lines. */
  streamArgs?: (prompt: string) => string[];
  /** Structured-output CLIs only: parse one stdout line into dashboard events.
   * Absent → the route streams stdout as raw text (the default for every CLI
   * without its own structured output format). */
  parseEvent?: (line: string) => import("./run-cli-support.mjs").ParsedEvent | null;
  /** Structured-output CLIs only: decide whether a stderr line is fatal.
   * Absent → the route falls back to the shared generic error regex. */
  stderrIsFatal?: (line: string) => boolean;
  /** Hard cap on one prompt delivered to the runtime's own API, in characters.
   * The CoS control API rejects longer text before any model turn, so the route
   * must preflight rather than discover it as an opaque HTTP 400. */
  maxPromptChars?: number;
};

/**
 * NO RUNTIME HERE MAY GRANT ITSELF MORE PERMISSION THAN THE AUDITED ONE.
 *
 * The permission model is per-worker AND per-CLI, but only one axis is written
 * down: WRITE_CAPABLE_TOOLS and the per-kind deny lists live in
 * claude-invocation.mjs — i.e. on Claude's path. A new CLI arriving with a
 * blanket auto-approve flag (`--always-approve`, `--yolo`,
 * `--dangerously-skip-permissions`, `--yes`) is not breaking that rule; it is
 * entering where the rule does not exist.
 *
 * Concretely: the `pdf` worker has Bash explicitly denied and must never regain
 * it. Pair Grok with `--always-approve` and that same worker gets Write and
 * Bash auto-approved — so the user's choice of runtime silently changes what a
 * worker may do to their files, while both paths look identical in the UI.
 *
 * If a CLI has no per-tool deny list to pair with, the answer is NOT to
 * auto-approve: it is to withhold the workers that write. Needing such a flag
 * to make a runtime work is a core architecture issue, not a line inside a
 * CLI-support PR.
 *
 * Enforced by tests/lib/clis-permissions.test.mjs, because a rule that only
 * lives in a comment is a rule the next contributor may never read.
 */
export const KNOWN: CliSpec[] = [
  // Claude and Codex are listed on every install but default to OFF in the
  // toggle store (cli-toggles.mjs): they are the two engines people tend to
  // have signed in for other work, not necessarily for career-ops.
  { id: "claude", name: "Claude Code", bin: "claude", run: "claude -p", url: "https://claude.ai/code", args: (p) => ["-p", p], parseEvent: parseClaudeEvent, stderrIsFatal: isFatalClaudeStderr },
  { id: "codex", name: "Codex", bin: "codex", run: "codex exec", url: "https://github.com/openai/codex", args: (p) => ["exec", p], streamArgs: codexStreamArgs, parseEvent: parseCodexEvent, stderrIsFatal: isFatalCodexStderr },
  { id: "gemini", name: "Gemini CLI", bin: "gemini", run: "gemini -p", url: "https://github.com/google-gemini/gemini-cli", args: (p) => ["-p", p] },
  { id: "kimi", name: "Kimi Code CLI", bin: "kimi", run: "kimi -p", url: "https://www.kimi.com/code/docs/en/", args: (p) => ["-p", p], streamArgs: kimiStreamArgs, parseEvent: parseKimiEvent, stderrIsFatal: isFatalKimiStderr },
  { id: "opencode", name: "OpenCode", bin: "opencode", run: "opencode run", url: "https://opencode.ai", args: (p) => ["run", p] },
  { id: "pi", name: "Pi", bin: "pi", run: "pi -p", url: "https://github.com/earendil-works/pi", args: (p) => ["--no-session", "-p", p] },
  { id: "copilot", name: "GitHub Copilot CLI", bin: "copilot", run: "copilot -p", url: "https://docs.github.com/en/copilot/github-copilot-in-the-cli", args: (p) => ["-p", p] },
  { id: "qwen", name: "Qwen CLI", bin: "qwen", run: "qwen -p", url: "https://qwen.ai/qwencode", args: (p) => ["-p", p] },
  { id: "antigravity", name: "Antigravity CLI", bin: "agy", run: "agy -p", url: "https://antigravity.google", args: (p) => ["-p", p] },
  // Grok Build speaks its own `--output-format streaming-json` schema, not
  // Claude's `stream-json`. It has a parser of its own now, so it streams
  // structured like the other two rather than falling through to raw stdout —
  // which displayed fine and recorded `tokens: 0` on every grok run.
  { id: "grok", name: "Grok Build CLI", bin: "grok", run: "grok -p", url: "https://docs.x.ai/build/overview", args: (p) => ["-p", p], streamArgs: (p) => ["-p", p, "--output-format", "streaming-json"], parseEvent: parseGrokEvent },
  { id: "hermes", name: "Hermes Agent", bin: "hermes", run: "hermes chat", url: "https://github.com/NousResearch/hermes-agent", args: (p) => ["chat", "-q", p, "--oneshot", "-Q", "--no-restore-cwd"] },
  { id: "omp", name: "Oh My Pi", bin: "omp", run: "omp -p", url: "https://github.com/can1357/oh-my-pi", args: (p) => ["-p", p] },
  // Chat On Steroids is an Electron app rather than a CLI, so `cos` is a small
  // wrapper over its Local control API: it starts one chat, waits for its final
  // answer and prints that on stdout. It needs the app running with
  // Settings → For developers → Local control API and Allow actions on.
  // CoS's control API rejects `text` over 64,000 characters with HTTP 400
  // invalid_body before a chat starts. Its bundled constant says 96,000, but the
  // live /v1/inputs schema enforces 64,000.
  { id: "cos", name: "Chat On Steroids", bin: "cos", run: "cos -p", url: "https://github.com/totec448-spec/chat-on-steroids", args: (p) => ["-p", p], maxPromptChars: 64_000 },
];

function searchDirs(): string[] {
  const home = os.homedir();
  const extra = [
    path.join(home, ".local/bin"),
    path.join(home, ".grok/bin"), // Grok Build CLI
    path.join(home, ".npm-global/bin"),
    path.join(home, ".bun/bin"),
    path.join(home, ".deno/bin"),
    path.join(home, ".kimi-code/bin"),
    path.join(home, ".opencode/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ];
  if (process.platform === "win32") {
    // Windows CLIs frequently install under per-user AppData roots and don't
    // reliably add themselves to PATH (e.g. Antigravity → %LOCALAPPDATA%\agy\bin).
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    extra.push(
      path.join(localAppData, "agy", "bin"), // Antigravity CLI
      path.join(localAppData, "grok", "bin"), // Grok Build CLI
      path.join(localAppData, "Microsoft", "WindowsApps"), // winget/Store shims
      path.join(appData, "npm"), // npm global prefix on Windows
    );
  }
  const fromPath = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  return [...new Set([...fromPath, ...extra])];
}

// On Windows, executables carry an extension (claude.exe, claude.cmd, ...).
// Mirror the shell's PATHEXT resolution so a native-installer claude.exe is
// found, not just an extensionless npm shim. On POSIX, "" keeps the bare name.
function binCandidates(bin: string): string[] {
  if (process.platform !== "win32") return [bin];
  const pathext = process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD";
  const exts = pathext
    .split(";")
    .map((e) => e.trim())
    .filter(Boolean)
    // Only include extensions that `child_process.spawn()` can execute directly.
    .filter((e) => [".com", ".exe", ".bat", ".cmd"].includes(e.toLowerCase()));

  // Try the bare name too (some environments provide an extensionless shim).
  return [bin, ...exts.map((ext) => bin + ext)];
}

export function findBin(bin: string, dirs = searchDirs()): string | null {
  for (const dir of dirs) {
    for (const candidate of binCandidates(bin)) {
      const p = path.join(dir, candidate);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

/**
 * Every known engine, installed or not.
 *
 * `enabled` is the Config page's switch, not a capability: an engine can be
 * installed and switched off (Claude and Codex start that way), and an engine
 * that is switched on but not installed still lists an Install link. Callers
 * that pick a runtime filter on BOTH.
 */
export function detectClis() {
  const dirs = searchDirs();
  const root = careerOpsRoot();
  const disabled = readDisabledClis(root);
  return KNOWN.map((c) => {
    const found = findBin(c.bin, dirs);
    return {
      id: c.id,
      name: c.name,
      run: c.run,
      url: c.url,
      installed: !!found,
      path: found,
      enabled: !disabled.has(c.id),
    };
  });
}

/** Whether `id` names an engine career-ops knows, installed or not. */
function isKnownCli(id: string): boolean {
  return KNOWN.some((c) => c.id === id);
}

/**
 * Flip one engine's switch and return the refreshed list for the page.
 *
 * The decision itself is pure and lives in cli-toggles.mjs (`decideToggle`) so
 * the one rule that can leave the dashboard with nothing to run on is covered
 * by the suite. This wrapper adds the PATH scan it needs and the post-write
 * re-check: two switches clicked at once can each pass a pre-write check, and
 * whichever request sees the empty usable set puts its own engine back.
 */
export function toggleCli(id: string, enabled: boolean) {
  if (!isKnownCli(id)) return null;
  const root = careerOpsRoot();
  const before = detectClis();
  const usableIds = before.filter((c) => c.installed && c.enabled).map((c) => c.id);
  // The set detectClis() already read, not a second trip to the store.
  const disabledNow = new Set(before.filter((c) => !c.enabled).map((c) => c.id));
  const decision = decideToggle(disabledNow, id, enabled, usableIds);
  if ("error" in decision) return decision;

  setCliEnabled(root, id, enabled);
  const clis = detectClis();
  const wasEnabled = before.find((c) => c.id === id)?.enabled === true;
  if (!enabled && wasEnabled && clis.filter((c) => c.installed && c.enabled).length === 0) {
    setCliEnabled(root, id, true);
    return { error: LAST_ENGINE_ERROR } as const;
  }
  return { clis } as const;
}

/**
 * The binary for `id`, while the engine is installed AND switched on.
 *
 * Both halves are required: a stale saved cliId must not reach an engine the
 * user switched off, and a switch must not invent a binary that is not there.
 */
export function resolveCli(id: string): { spec: CliSpec; binPath: string } | null {
  const spec = KNOWN.find((c) => c.id === id);
  if (!spec || !isCliEnabled(careerOpsRoot(), id)) return null;
  const binPath = findBin(spec.bin);
  if (!binPath) return null;
  return { spec, binPath };
}

export type CliResolution = { spec: CliSpec; binPath: string; substitutedFrom: string | null };

/**
 * resolveCli() for a cliId that came from the client's saved config.
 *
 * A saved id outlives the CLI it names (#4012). /api/run's client re-checks it
 * before sending (#4019), but every other AI surface sends it as-is, so this
 * applies the same rule on the server: the requested CLI while it is installed,
 * otherwise the sole installed one (#4607).
 *
 * A caller that gets a substitution MUST use `spec.id` from here on, not the id
 * it was sent: fencing, capability checks and per-CLI argv are all keyed on the
 * id, and running one CLI under another's fencing is the mismatch #2507 is about.
 */
export function resolveCliOrFallback(id: string): CliResolution | null {
  const direct = resolveCli(id);
  if (direct) return { ...direct, substitutedFrom: null };
  const clis = detectClis();
  // The engine is installed but switched off in Config: run on the engine
  // Config and the client resolver would choose — remembered first, then the
  // first usable — rather than 404, and say so via substitutedFrom. This is the
  // cross-browser case: another profile still holds the id in localStorage
  // after this one turned the engine off. One rule everywhere matters here:
  // CV Studio sends the raw saved id, so picking a different engine from a job
  // would make the two surfaces disagree about the same choice.
  // A stale/unknown id is still not guessed at: that is the #4607 rule below.
  const requested = clis.find((c) => c.id === id);
  if (requested?.installed && requested.enabled === false) {
    const choice = pickDefaultInstalled(clis, readRememberedCli(careerOpsRoot()));
    const fallback = choice ? resolveCli(choice) : null;
    if (fallback) return { ...fallback, substitutedFrom: id };
  }
  const pick = pickUsableCli(id, clis, readRememberedCli(careerOpsRoot()));
  if (!pick.id) return null;
  const fallback = resolveCli(pick.id);
  return fallback ? { ...fallback, substitutedFrom: pick.substitutedFrom } : null;
}

/** The notice a route shows when it ran a different CLI than the one it was sent. */
export function cliSubstitutionNotice(r: CliResolution): string | null {
  if (!r.substitutedFrom) return null;
  return `Saved CLI '${r.substitutedFrom}' is unavailable — using ${r.spec.name} instead. Pick one in Config to make this permanent.`;
}

/** The 404 body when no CLI can be resolved: which CLIs ARE installed, and where to choose. */
export function cliUnavailableError(id: string): { error: string; installed: string[] } {
  const all = detectClis();
  const installed = installedCliIds(all);
  const switchedOff = all.filter((c) => c.installed && c.enabled === false).map((c) => c.id);
  const error = installed.length
    ? `CLI '${id}' is not available. Available: ${installed.join(", ")} — choose one in Config.`
    : switchedOff.length
      ? `CLI '${id}' is not available, and every installed engine is switched off (${switchedOff.join(", ")}). Switch one on in Config.`
      : `CLI '${id}' is not available, and no supported CLI is installed. Install one, then choose it in Config.`;
  return { error, installed };
}
