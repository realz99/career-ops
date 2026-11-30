/**
 * model-lists.mjs — the models the Config page offers for Claude Code and Codex.
 *
 * With ANTHROPIC_API_KEY / OPENAI_API_KEY in the server's environment the list is
 * polled from that provider. Without one it is the built-in list (Claude) or the
 * catalog the Codex CLI keeps in models_cache.json (Codex; a built-in snapshot of
 * it when that file is missing, unreadable or empty). The CLIs' own stored logins are never read. `source` says which list the user is looking
 * at, and `liveError` why an attempted poll did not produce it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isModelId } from "./model-id.mjs";

// Active models only: retired ones, and those about to retire, are left out.
export const CLAUDE_MODELS = Object.freeze([
  { id: "claude-fable-5-2", name: "Claude Fable 5.2" },
  { id: "claude-fable-5-1", name: "Claude Fable 5.1" },
  { id: "claude-fable-5", name: "Claude Fable 5" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5" },
  { id: "claude-opus-5", name: "Claude Opus 5" },
  { id: "claude-opus-4-8", name: "Claude Opus 4.8" },
  { id: "claude-opus-4-7", name: "Claude Opus 4.7" },
  { id: "claude-opus-4-6", name: "Claude Opus 4.6" },
  { id: "claude-opus-4-5", name: "Claude Opus 4.5" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "claude-sonnet-5", name: "Claude Sonnet 5" },
  { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
  { id: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
]);

// Snapshot of codex-cli 0.172.0's models_cache.json, taken 29 Nov 2026: the models
// it lists, in its order. Used only when the cache gives none and no poll succeeds.
export const CODEX_FALLBACK = Object.freeze([
  { id: "gpt-6.2-sol", name: "GPT-6.2-Sol" },
  { id: "gpt-6.2-astra", name: "GPT-6.2-Astra" },
  { id: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
  { id: "gpt-6.1-sol", name: "GPT-6.1-Sol" },
  { id: "gpt-6-astra", name: "GPT-6-Astra" },
  { id: "gpt-6-sol", name: "GPT-6-Sol" },
  { id: "gpt-6-luna", name: "GPT-6-Luna" },
  { id: "gpt-5.6-sol", name: "GPT-5.6-Sol" },
  { id: "gpt-5.6-terra", name: "GPT-5.6-Terra" },
  { id: "gpt-5.6-luna", name: "GPT-5.6-Luna" },
]);

const TIMEOUT_MS = 8_000;
const MAX_PAGES = 20;
export const CACHE_MS = 10 * 60_000;

class ModelListError extends Error {}

/**
 * One page of Anthropic's Models API, reduced to what the picker shows.
 * @param {unknown} body
 * @returns {{ models: { id: string, name: string }[], next: string | null }}
 */
export function parseAnthropicPage(body) {
  const page = /** @type {any} */ (body);
  if (!Array.isArray(page?.data)) throw new ModelListError("the Models API sent an unexpected answer");
  const models = page.data
    .filter((m) => isModelId("claude", m?.id))
    .map((m) => ({ id: m.id, name: typeof m.display_name === "string" && m.display_name ? m.display_name : m.id }));
  const next = page.has_more === true && typeof page.last_id === "string" && page.last_id ? page.last_id : null;
  return { models, next };
}

// OpenAI's list mixes every product. These are the families that chat or code.
const CHAT_MODEL = /^(gpt-|o\d|codex|chatgpt-)/;
const OTHER_PRODUCT = /(audio|realtime|image|tts|transcribe|search|embedding|moderation|instruct)/;

/**
 * @param {unknown} body
 * @returns {{ id: string, name: string }[]}
 */
export function parseOpenAiModels(body) {
  const list = /** @type {any} */ (body)?.data;
  if (!Array.isArray(list)) throw new ModelListError("the Models API sent an unexpected answer");
  return list
    .filter((m) => isModelId("codex", m?.id) && CHAT_MODEL.test(m.id) && !OTHER_PRODUCT.test(m.id))
    .map((m) => ({ id: m.id, name: m.id }))
    .sort((a, b) => a.id.localeCompare(b.id, "en"));
}

async function getJson(fetchImpl, url, headers, signal) {
  // redirect: never carry the key to another host
  const res = await fetchImpl(url, { headers, redirect: "error", signal });
  if (!res.ok) throw new ModelListError(`the Models API answered ${res.status}`);
  return res.json();
}

async function pollAnthropic(key, fetchImpl, signal) {
  const found = new Map();
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL("https://api.anthropic.com/v1/models?limit=1000");
    if (after) url.searchParams.set("after_id", after);
    const body = await getJson(fetchImpl, url, { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal);
    const { models, next } = parseAnthropicPage(body);
    for (const m of models) found.set(m.id, m);
    if (!next || next === after) break;
    after = next;
  }
  return [...found.values()];
}

async function pollOpenAi(key, fetchImpl, signal) {
  return parseOpenAiModels(await getJson(fetchImpl, new URL("https://api.openai.com/v1/models"), { authorization: `Bearer ${key}` }, signal));
}

/**
 * The models Codex's own picker shows, from its cache file, in Codex's order.
 * @param {unknown} body
 * @returns {{ id: string, name: string }[]}
 */
export function parseCodexCache(body) {
  const list = /** @type {any} */ (body)?.models;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m) => isModelId("codex", m?.slug) && m.visibility === "list")
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity) || 0)
    .map((m) => ({ id: m.slug, name: typeof m.display_name === "string" && m.display_name ? m.display_name : m.slug }));
}

async function readCodexCache(env, home = os.homedir()) {
  const dir = env.CODEX_HOME?.trim() || path.join(home, ".codex");
  try {
    return parseCodexCache(JSON.parse(await fs.promises.readFile(path.join(dir, "models_cache.json"), "utf8")));
  } catch {
    return []; // no cache yet, or unreadable: the caller uses CODEX_FALLBACK
  }
}

const LISTS = {
  claude: { envKey: "ANTHROPIC_API_KEY", poll: pollAnthropic },
  codex: { envKey: "OPENAI_API_KEY", poll: pollOpenAi },
};

/**
 * A lister with its own ~10 minute cache of live results. Failures and the
 * offline lists are not cached, so adding a key or a network takes effect at once.
 * @param {{ fetchImpl?: typeof fetch, now?: () => number, home?: string }} [deps]
 */
export function createModelLister({ fetchImpl = (...a) => fetch(...a), now = Date.now, home } = {}) {
  /** @type {Map<string, { at: number, key: string, models: { id: string, name: string }[] }>} */
  const cache = new Map();
  /**
   * @param {import("./model-id.mjs").ModelCli} cliId
   * @param {{ env?: Record<string, string | undefined>, refresh?: boolean }} [opts]
   * @returns {Promise<{ source: "live" | "built-in" | "codex-cache", models: readonly { id: string, name: string }[], liveError?: string }>}
   */
  return async function listModels(cliId, { env = process.env, refresh = false } = {}) {
    const { envKey, poll } = LISTS[cliId];
    /** @returns {Promise<{ source: "built-in" | "codex-cache", models: readonly { id: string, name: string }[] }>} */
    const offline = async () => {
      if (cliId === "claude") return { source: "built-in", models: CLAUDE_MODELS };
      const models = await readCodexCache(env, home);
      return models.length ? { source: "codex-cache", models } : { source: "built-in", models: CODEX_FALLBACK };
    };
    const key = env[envKey]?.trim();
    if (!key) return offline();
    const hit = cache.get(cliId);
    if (!refresh && hit && hit.key === key && now() - hit.at < CACHE_MS) return { source: "live", models: hit.models };
    try {
      const models = await poll(key, fetchImpl, AbortSignal.timeout(TIMEOUT_MS));
      if (!models.length) throw new ModelListError("the Models API listed no usable models");
      cache.set(cliId, { at: now(), key, models });
      return { source: "live", models };
    } catch (err) {
      // Our own messages only: another error's text could echo the key.
      const liveError =
        err instanceof ModelListError ? err.message
        : err instanceof Error && err.name === "TimeoutError" ? "the Models API did not answer in time"
        : "the Models API could not be reached";
      return { ...(await offline()), liveError };
    }
  };
}
