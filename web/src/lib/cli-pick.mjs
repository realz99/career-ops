// Plain .mjs so tests/lib/saved-cli-pick.test.mjs can import the REAL functions
// under `node --test` (no TypeScript loader). saved-cli.ts re-exports these, so
// there is one implementation rather than a mirrored copy in the suite.

/**
 * An engine a run may actually use: installed AND switched on in Config.
 *
 * `enabled` is absent in older payloads and in every caller that predates the
 * switches, so only an explicit `false` excludes an engine — an entry without
 * the field keeps the old meaning of "installed".
 */
function usable(c) {
  return !!c && !!c.installed && c.enabled !== false;
}

/** The single usable CLI, or null when there is not exactly one. */
export function pickSoleInstalled(clis) {
  const installed = (clis || []).filter(usable);
  return installed.length === 1 ? installed[0].id : null;
}

/**
 * The CLI the Config page should start on: the remembered one (CAREER_OPS_CLI)
 * while it is installed, otherwise the first installed one, whatever the count.
 *
 * Config renders this as the active choice, so it must also be the value that
 * gets persisted. Persisting only the SOLE installed CLI left anyone with two
 * or more looking at a selected CLI over empty localStorage -- and every AI
 * surface reads that key, so they all silently did nothing.
 *
 * @param {unknown[]} clis
 * @param {string | null} [remembered]
 */
export function pickDefaultInstalled(clis, remembered = null) {
  return keepIfInstalled(remembered, clis) || (clis || []).find(usable)?.id || null;
}

/**
 * `id` when it is still an installed CLI, otherwise null.
 *
 * A saved id outlives the CLI it names: swap one install for another and the
 * old id stays in localStorage, and every run against it 404s (#4012).
 */
export function keepIfInstalled(id, clis) {
  if (!id) return null;
  return (clis || []).some((c) => c && c.id === id && usable(c)) ? id : null;
}

/**
 * The CLI a server route should run for a requested `id`, by the same rule the
 * client's resolveCliId() applies before a Run: `id` itself while it is
 * installed, otherwise the remembered CLI (CAREER_OPS_CLI) while it is
 * installed, otherwise the sole installed CLI. `substitutedFrom` names the
 * requested id whenever the answer is a different CLI, so the caller can say so
 * instead of silently running another runtime. `id` is null when there is no
 * unambiguous answer (nothing installed, or two or more to choose between).
 *
 * Every AI route but Run sends the saved id unchecked, so without this a stale
 * one 404s on each of them with no way back (#4607).
 *
 * @param {string | null | undefined} id
 * @param {unknown[]} clis
 * @param {string | null} [remembered]
 */
export function pickUsableCli(id, clis, remembered = null) {
  const kept = keepIfInstalled(id, clis);
  if (kept) return { id: kept, substitutedFrom: null };
  const fallback = keepIfInstalled(remembered, clis) || pickSoleInstalled(clis);
  return fallback ? { id: fallback, substitutedFrom: id || null } : { id: null, substitutedFrom: null };
}

/**
 * What a client run should do with a saved cliId, given the current list.
 *
 * The switches make three cases that used to look identical (#4012) distinct,
 * and only one of them may overwrite the user's saved choice:
 *
 * - usable            -> it
 * - installed but OFF -> the engine Config would show, and `switched-off` so the
 *                        caller can say which switch moved the run and KEEP the
 *                        saved id (switch it back on and it is chosen again)
 * - missing/unknown   -> the engine Config would show, as `not-installed`, which
 *                        the caller persists (the saved CLI is gone)
 * - nothing saved     -> the engine Config would show, as a seed
 *
 * `id` is null when nothing is usable — the caller then says so instead of
 * launching a run that 404s.
 *
 * @param {string | null | undefined} saved
 * @param {unknown[]} clis
 * @param {string | null} [remembered]
 * @returns {{ id: string | null, stale: null | "not-installed" | "switched-off" }}
 */
export function pickForSaved(saved, clis, remembered = null) {
  if (keepIfInstalled(saved, clis)) return { id: saved, stale: null };
  const entry = (clis || []).find((c) => c && c.id === saved);
  const switchedOff = !!saved && entry?.installed === true && entry?.enabled === false;
  return {
    id: pickDefaultInstalled(clis, remembered),
    stale: saved ? (switchedOff ? "switched-off" : "not-installed") : null,
  };
}

/** Usable CLI ids (installed and switched on), for an error that tells the
 *  user what they can pick. Switched-off engines are not a choice. */
export function installedCliIds(clis) {
  return (clis || []).filter((c) => usable(c) && typeof c.id === "string").map((c) => c.id);
}
