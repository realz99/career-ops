import { pickForSaved } from "./cli-pick.mjs";
import { CONFIG_KEY, writeConfig } from "./config-events.mjs";

export { CONFIG_KEY } from "./config-events.mjs";

export function readSavedCliId(): string | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    const id = raw ? JSON.parse(raw).cliId : "";
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

export function persistCliId(cliId: string) {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    const prev = raw ? JSON.parse(raw) : {};
    writeConfig(localStorage, typeof window === "undefined" ? null : window, {
      ...prev, mode: prev.mode || "cli", cliId,
    });
  } catch {
    /* quota / private mode */
  }
}

export { pickDefaultInstalled, pickSoleInstalled } from "./cli-pick.mjs";

// /api/clis is parsed with a type assertion, not runtime-checked, so a bad
// entry (null, a string, {id: 123}) would otherwise reach .some()/filter()
// and either throw or silently pick a CLI with no real id. One malformed
// entry invalidates the whole response — we don't know what else is wrong
// with it, so fall through to the same "can't check" path as a network error.
function isCliEntry(c: unknown): c is { id: string; installed?: boolean; enabled?: boolean } {
  if (typeof c !== "object" || c === null) return false;
  const { id, installed, enabled } = c as { id?: unknown; installed?: unknown; enabled?: unknown };
  return (
    typeof id === "string" &&
    id !== "" &&
    (installed === undefined || typeof installed === "boolean") &&
    (enabled === undefined || typeof enabled === "boolean")
  );
}

/**
 * Saved Config cliId if it is still installed, otherwise the only installed CLI
 * (and persist that pick). Returns null when neither resolves — the caller then
 * shows the "open Config" message rather than launching a run that 404s.
 *
 * The saved id is validated against /api/clis, not trusted blind: an install
 * swapped from one CLI to another leaves a stale id in localStorage, and
 * `resolveCli()` on the server returns null for it, so every run fails with
 * `CLI '<id>' not found` until Config is reopened (#4012).
 *
 * `onStale` fires when a saved id is dropped, with the id that replaced it (or
 * null) and why. A not-installed replacement is persisted (the old value is
 * otherwise gone without a trace — and a transient `installed: false`, a
 * reinstall in flight or a PATH not yet refreshed, is enough to trigger it).
 * A switched-off engine is not persisted over: its switch is the user's own
 * setting and turning it back on must restore their saved choice.
 */
// /api/clis is a synchronous PATH scan — no subprocesses — so this is slack,
// not an estimate.
const CLIS_TIMEOUT_MS = 5000;

export type CliPickReason = "not-installed" | "switched-off";

export async function resolveCliId(
  onStale?: (stale: string, replacement: string | null, reason: CliPickReason) => void,
): Promise<string | null> {
  const saved = readSavedCliId();
  let clis: { id: string; installed?: boolean; enabled?: boolean }[] | undefined;
  let remembered: string | null = null;
  try {
    // Bounded: every job start awaits this, so a stalled request would leave
    // the job at "Starting…" instead of reaching the saved-id fallback below.
    const r = await fetch("/api/clis", { signal: AbortSignal.timeout(CLIS_TIMEOUT_MS) });
    if (r.ok) {
      const d = (await r.json()) as {
        clis?: { id: string; installed?: boolean; enabled?: boolean }[];
        remembered?: unknown;
      };
      clis = d.clis;
      if (typeof d.remembered === "string") remembered = d.remembered;
    }
  } catch {
    // network error or timeout — fall through to the not-an-array guard below
  }
  if (!Array.isArray(clis) || !clis.every(isCliEntry)) {
    // /api/clis unreachable, errored, or malformed — can't check. Trust the
    // saved id rather than stranding a working setup on a transient failure.
    return saved;
  }
  const pick = pickForSaved(saved, clis, remembered);

  // Nothing saved yet: seed the same choice Config renders, so a run begun
  // before Config was ever opened does not stop on "No CLI configured" while
  // engines are switched on.
  //
  // The lookup awaited /api/clis: a Config save made meanwhile is newer than
  // this pick, so it is kept rather than overwritten.
  if (!pick.stale) {
    if (!saved && pick.id && readSavedCliId() === saved) persistCliId(pick.id);
    return pick.id;
  }

  // A switched-off engine is NOT stale: the engine is still there and one click
  // in Config brings it back, so the saved id is left alone and switching it
  // back on restores the user's choice. A missing engine is persisted over.
  if (pick.stale === "not-installed" && pick.id && readSavedCliId() === saved) persistCliId(pick.id);
  if (saved) onStale?.(saved, pick.id, pick.stale);
  return pick.id;
}
