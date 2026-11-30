import { readJsonObject } from "@/lib/json-body";
import { MAX_CONTEXT, readRoleContext, writeRoleContext } from "@/lib/role-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ n: string }> };

export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const text = readRoleContext((await params).n);
    return text === null ? Response.json({ error: "No such role." }, { status: 404 }) : Response.json({ text });
  } catch {
    return Response.json({ error: "The saved context could not be read." }, { status: 500 });
  }
}

export async function PUT(req: Request, { params }: RouteContext) {
  const body = await readJsonObject<{ text?: unknown }>(req, { maxBytes: 32_768 });
  if (typeof body?.text !== "string") return Response.json({ error: "text required" }, { status: 400 });
  const text = body.text.trim();
  if (text.length > MAX_CONTEXT) return Response.json({ error: `Keep it under ${MAX_CONTEXT} characters.` }, { status: 400 });
  try {
    return writeRoleContext((await params).n, text) ? Response.json({ ok: true, text }) : Response.json({ error: "No such role." }, { status: 404 });
  } catch {
    return Response.json({ error: "The context could not be saved." }, { status: 500 });
  }
}
