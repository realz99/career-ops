import { careerOpsRoot } from "@/lib/career-ops";
import { copilotBridgePairing } from "@/lib/copilot-bridge.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return copilotBridgePairing(request, careerOpsRoot());
}
