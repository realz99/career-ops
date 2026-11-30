import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CACHE_MS, CLAUDE_MODELS, CODEX_FALLBACK, createModelLister, parseAnthropicPage, parseCodexCache, parseOpenAiModels } from "../../src/lib/model-lists.mjs";

const answer = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const SECRET = "sk-secret-value";

test("parseAnthropicPage keeps claude ids, falls back to the id, and follows has_more", () => {
  const page = parseAnthropicPage({ data: [{ id: "claude-a", display_name: "A" }, { id: "claude-b" }, { id: "gpt-5" }, null, {}], has_more: true, last_id: "claude-b" });
  assert.deepEqual(page, { models: [{ id: "claude-a", name: "A" }, { id: "claude-b", name: "claude-b" }], next: "claude-b" });
  assert.equal(parseAnthropicPage({ data: [], has_more: false, last_id: "x" }).next, null);
  for (const bad of [null, {}, { data: "x" }, 3]) assert.throws(() => parseAnthropicPage(bad), /Models API/);
});

test("parseOpenAiModels keeps chat and codex families only, sorted", () => {
  const ids = ["o3", "gpt-5", "codex-mini", "gpt-4o-audio", "gpt-realtime", "whisper-1", "text-embedding-3", "gpt-image-1", "dall-e-3", "gpt-5"].slice(0, 9);
  assert.deepEqual(parseOpenAiModels({ data: [...ids.map((id) => ({ id })), null] }).map((m) => m.id), ["codex-mini", "gpt-5", "o3"]);
  assert.throws(() => parseOpenAiModels({}), /Models API/);
});

test("without a key nothing is fetched: built-in lists for claude and codex", async () => {
  const list = createModelLister({ home: "/nonexistent", fetchImpl: () => assert.fail("must not fetch") });
  for (const env of [{}, { ANTHROPIC_API_KEY: "  ", OPENAI_API_KEY: "" }]) {
    assert.deepEqual(await list("claude", { env }), { source: "built-in", models: CLAUDE_MODELS });
    assert.deepEqual(await list("codex", { env }), { source: "built-in", models: CODEX_FALLBACK });
  }
});

test("each key goes only to its own provider, in the documented header", async () => {
  const calls = [];
  const list = createModelLister({ fetchImpl: async (url, init) => { calls.push({ url: String(url), init }); return answer({ data: [{ id: "claude-a" }, { id: "gpt-5" }] }); } });
  const env = { ANTHROPIC_API_KEY: "ant", OPENAI_API_KEY: "oai" };
  assert.equal((await list("claude", { env })).source, "live");
  assert.equal((await list("codex", { env })).source, "live");
  assert.match(calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/models/);
  assert.equal(calls[0].init.headers["x-api-key"], "ant");
  assert.equal(calls[0].init.headers["anthropic-version"], "2023-06-01");
  assert.equal(calls[1].url, "https://api.openai.com/v1/models");
  assert.equal(calls[1].init.headers.authorization, "Bearer oai");
  for (const c of calls) {
    assert.equal(c.init.redirect, "error");
    assert.ok(c.init.signal instanceof AbortSignal);
  }
});

test("claude pages are followed and merged", async () => {
  const pages = [{ data: [{ id: "claude-a" }], has_more: true, last_id: "claude-a" }, { data: [{ id: "claude-b" }], has_more: false }];
  const urls = [];
  const list = createModelLister({ fetchImpl: async (url) => { urls.push(String(url)); return answer(pages[urls.length - 1]); } });
  assert.deepEqual((await list("claude", { env: { ANTHROPIC_API_KEY: "k" } })).models.map((m) => m.id), ["claude-a", "claude-b"]);
  assert.match(urls[1], /after_id=claude-a/);
});

test("a server that never ends its pages is bounded", async () => {
  let n = 0;
  const list = createModelLister({ fetchImpl: async () => answer({ data: [{ id: `claude-${++n}` }], has_more: true, last_id: `claude-${n}` }) });
  await list("claude", { env: { ANTHROPIC_API_KEY: "k" } });
  assert.equal(n, 20);
});

test("live results are cached for 10 minutes, per key; refresh polls again", async () => {
  let t = 0, n = 0;
  const list = createModelLister({ now: () => t, fetchImpl: async () => { n++; return answer({ data: [{ id: "claude-a" }] }); } });
  const env = { ANTHROPIC_API_KEY: "k" };
  await list("claude", { env });
  await list("claude", { env });
  assert.equal(n, 1);
  await list("claude", { env, refresh: true });
  assert.equal(n, 2);
  t = CACHE_MS + 1;
  await list("claude", { env });
  assert.equal(n, 3);
  await list("claude", { env: { ANTHROPIC_API_KEY: "other" } });
  assert.equal(n, 4);
});

test("a failed poll says so, never echoes the key, and is not cached", async () => {
  let n = 0;
  const failures = [
    async () => answer({}, 401),
    async () => { throw new Error(`bad header ${SECRET}`); },
    async () => { throw Object.assign(new Error("x"), { name: "TimeoutError" }); },
    async () => answer({ nope: 1 }),
    async () => answer({ data: [] }),
  ];
  const list = createModelLister({ fetchImpl: () => failures[n++]() });
  for (let i = 0; i < failures.length; i++) {
    const out = await list("claude", { env: { ANTHROPIC_API_KEY: SECRET } });
    assert.equal(out.source, "built-in");
    assert.deepEqual(out.models, CLAUDE_MODELS);
    assert.ok(out.liveError);
    assert.ok(!JSON.stringify(out).includes(SECRET));
  }
  assert.equal(n, failures.length);
});

const CATALOG = { models: [
  { slug: "gpt-b", display_name: "B", visibility: "list", priority: 2 },
  { slug: "gpt-hidden", visibility: "hide", priority: 0 },
  { slug: "--flag", visibility: "list", priority: 0 },
  { slug: "gpt-a", visibility: "list", priority: 1 },
  null,
] };
const CODEX = [{ id: "gpt-a", name: "gpt-a" }, { id: "gpt-b", name: "B" }];

test("parseCodexCache keeps listed models in Codex's order", () => {
  assert.deepEqual(parseCodexCache(CATALOG), CODEX);
  for (const bad of [null, {}, { models: "x" }]) assert.deepEqual(parseCodexCache(bad), []);
});

test("codex falls back to its own cache, from CODEX_HOME or the home folder", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-models-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, ".codex");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "models_cache.json"), JSON.stringify(CATALOG));
  const list = createModelLister({ home, fetchImpl: async () => answer({}, 401) });
  assert.deepEqual(await list("codex", { env: {} }), { source: "codex-cache", models: CODEX });
  const failed = await list("codex", { env: { OPENAI_API_KEY: SECRET } });
  assert.equal(failed.source, "codex-cache");
  assert.ok(failed.liveError);
  const elsewhere = createModelLister({ home: "/nonexistent" });
  assert.equal((await elsewhere("codex", { env: { CODEX_HOME: dir } })).source, "codex-cache");
  fs.writeFileSync(path.join(dir, "models_cache.json"), "{");
  assert.deepEqual(await list("codex", { env: {} }), { source: "built-in", models: CODEX_FALLBACK });
});

test("codex with no cache and no working key gives the snapshot, never an empty list", async () => {
  assert.equal(CODEX_FALLBACK.length, 10);
  const list = createModelLister({ home: "/nonexistent", fetchImpl: async () => answer({}, 401) });
  assert.deepEqual(await list("codex", { env: {} }), { source: "built-in", models: CODEX_FALLBACK });
  const failed = await list("codex", { env: { OPENAI_API_KEY: SECRET } });
  assert.equal(failed.source, "built-in");
  assert.deepEqual(failed.models, CODEX_FALLBACK);
  assert.ok(failed.liveError);
});
