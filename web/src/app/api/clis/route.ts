import { NextResponse } from "next/server";
import { careerOpsRoot } from "@/lib/career-ops";
import { detectClis, toggleCli } from "@/lib/clis";
import { readRememberedCli } from "@/lib/remembered-cli.mjs";

export const dynamic = "force-dynamic";

// Detects which agnostic CLIs are installed on THIS machine (local-first). The
// web delegates career-ops to one of these in headless mode, on the user's own
// auth/tokens — no API key needed.
//
// `enabled` is the Config page's on/off switch; `installed` is whether the
// binary is on PATH. A run needs both.
export async function GET() {
  return NextResponse.json({ clis: detectClis(), remembered: readRememberedCli(careerOpsRoot()) });
}

// Flip one engine's switch. Local-first: this is a setting file in the data
// root, not a per-user account flag, and the route is only reachable on the
// machine running the dashboard.
//
// Responds with the refreshed list rather than `{ok:true}` so the page renders
// exactly what the server stored — no optimistically-toggled state to drift.
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const { id, enabled } = (body ?? {}) as { id?: unknown; enabled?: unknown };
  if (typeof id !== "string" || typeof enabled !== "boolean") {
    return NextResponse.json({ error: "Expected { id: string, enabled: boolean }." }, { status: 400 });
  }
  const result = toggleCli(id, enabled);
  if (!result) {
    return NextResponse.json({ error: `Unknown engine '${id}'.` }, { status: 400 });
  }
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 409 });
  }
  // The list toggleCli already built: one PATH scan per click, and the page
  // renders exactly what the server stored.
  return NextResponse.json({ clis: result.clis, remembered: readRememberedCli(careerOpsRoot()) });
}
