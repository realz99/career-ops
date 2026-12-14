import { runCoreCli } from "@/lib/core-cli";
import { readJsonObject } from "@/lib/json-body";
import { isJdRef } from "@/lib/jd-source.mjs";
import { postingUrl } from "@/lib/posting-url.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The posting link a user found after pasting an advert. The saved advert is a
// `local:jds/…` archive with no URL of its own, so this delegates to the core's
// capture writer (capture-jd.mjs --attach): the archive's header records the
// link, the pipeline row keeps citing the archive, and nothing is evaluated.
export async function POST(request: Request) {
  const body = await readJsonObject<{ ref?: unknown; url?: unknown }>(request, { maxBytes: 8 * 1024 });
  if (!body) return Response.json({ ok: false, error: "bad request" }, { status: 400 });

  const ref = typeof body.ref === "string" ? body.ref.trim() : "";
  if (!isJdRef(ref)) {
    return Response.json({ ok: false, error: "That is not a job description saved by career-ops." }, { status: 400 });
  }
  const url = postingUrl(body.url);
  if (!url) {
    return Response.json({ ok: false, error: "Enter the job's web link, starting with https://." }, { status: 400 });
  }

  const result = await runCoreCli("capture-jd", ["--attach", ref, "--url", url, "--json"], { signal: request.signal });
  if (result.code !== 0) {
    return Response.json({ ok: false, error: "Could not save that link on the saved advert." }, { status: 422 });
  }

  let saved: { url?: unknown; previous?: unknown } | null = null;
  try {
    saved = JSON.parse(result.stdout);
  } catch {
    saved = null;
  }
  const savedUrl = saved && typeof saved.url === "string" ? postingUrl(saved.url) : null;
  if (!savedUrl) {
    return Response.json({ ok: false, error: "The link was not saved." }, { status: 422 });
  }
  return Response.json({
    ok: true,
    url: savedUrl,
    previous: saved && typeof saved.previous === "string" ? saved.previous : null,
  });
}
