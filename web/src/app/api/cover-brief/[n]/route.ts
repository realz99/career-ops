import fs from "node:fs";
import { NextResponse } from "next/server";
import { findReportFile } from "@/lib/career-ops";
import { buildCoverAutofill } from "@/lib/cover-autofill.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ n: string }> }) {
  const n = (await params).n;
  if (!/^\d+$/.test(n)) return NextResponse.json({ error: "Invalid report number." }, { status: 400 });
  const reportFile = findReportFile(n);
  if (!reportFile) return NextResponse.json({ error: "Evaluation report not found." }, { status: 404 });
  return NextResponse.json(buildCoverAutofill(fs.readFileSync(reportFile, "utf8")));
}
