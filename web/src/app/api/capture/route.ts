import { runCoreCli } from "@/lib/core-cli";
import { parseEvaluationPosting } from "@/lib/evaluation-posting.mjs";
import { readJsonObject } from "@/lib/json-body";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await readJsonObject<{ url?: unknown; title?: unknown; description?: unknown }>(request, { maxBytes: 400_000 });
  if (!body) return Response.json({ error: "Invalid posting." }, { status: 400 });
  const posting = parseEvaluationPosting(body.url, body.description);
  if (!posting.ok) return Response.json({ error: posting.error }, { status: 400 });
  if (!posting.url || !posting.description) return Response.json({ error: "Provide both the posting URL and the full description." }, { status: 400 });
  const title = typeof body.title === "string" ? body.title.slice(0, 240) : "";
  const result = await runCoreCli("capture-jd", ["--url", posting.url, "--title", title, "--text-file", "-", "--json", "--add-missing-text"], { input: posting.description, signal: request.signal });
  if (result.code !== 0) return Response.json({ error: "Could not save the posting to the Pipeline." }, { status: 422 });
  const capture = JSON.parse(result.stdout);
  return Response.json({ duplicate: Boolean(capture.duplicate), savedDescription: Boolean(capture.capture) });
}
