import { careerOpsRoot } from "@/lib/career-ops";
import { codexConfigModel } from "@/lib/codex-model.mjs";
import { atomicWrite } from "@/lib/core/safe-write";
import { readJsonObject } from "@/lib/json-body";
import { createModelLister } from "@/lib/model-lists.mjs";
import { hasModelSetting, isModelId } from "@/lib/model-id.mjs";
import { readSavedModel, readSettings, saveModel } from "@/lib/model-settings.mjs";
import { defaultClaudeModel } from "@/lib/spend-tier-model.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const listModels = createModelLister();
const message = (err: unknown) => (err instanceof Error ? err.message : "could not be read");

// The models the Config page offers for a CLI, and which one is in effect. Only
// Claude Code and Codex take theirs from the web; the rest keep their own default.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const cli = params.get("cli");
  if (!hasModelSetting(cli)) return Response.json({ supported: false });
  const root = careerOpsRoot();
  let saved: string | null;
  let fallback;
  try {
    saved = readSavedModel(root, cli);
    fallback = cli === "claude" ? defaultClaudeModel(root, process.env) : { source: "codex-config", ...codexConfigModel() };
  } catch (err) {
    // Runs fail on the same file, so show the reason rather than a default.
    return Response.json({ error: message(err) }, { status: 409 });
  }
  const list = await listModels(cli, { refresh: params.get("refresh") === "1" });
  return Response.json({ supported: true, ...list, saved, default: fallback });
}

// { cli, model: "…" } saves the choice, { cli, model: null } clears it.
export async function PUT(req: Request) {
  const body = await readJsonObject<{ cli?: unknown; model?: unknown }>(req, { maxBytes: 4096 });
  const cli = body?.cli;
  if (!hasModelSetting(cli)) return Response.json({ error: "Only Claude Code and Codex have a model setting." }, { status: 400 });
  const model = body?.model;
  if (model !== null && !isModelId(cli, model)) {
    const error = cli === "claude"
      ? "Model must look like claude-opus-5-5 (lowercase letters, digits, dots and dashes)."
      : "Model must start with a letter or digit and use only letters, digits and . _ : / - (80 at most).";
    return Response.json({ error }, { status: 400 });
  }
  const root = careerOpsRoot();
  try {
    readSettings(root);
  } catch (err) {
    return Response.json({ error: message(err) }, { status: 409 });
  }
  try {
    return Response.json({ ok: true, saved: saveModel(root, cli, model, atomicWrite) });
  } catch (err) {
    return Response.json({ error: `Could not save the model: ${message(err)}` }, { status: 500 });
  }
}
