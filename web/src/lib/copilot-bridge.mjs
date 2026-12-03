import fs from "node:fs";
import path from "node:path";

// This credential is handed only to a same-origin Copilot Connect request.
// The dashboard's normal profile response and rendered pages never include it.
export function copilotBridgePairing(request, root, env = process.env) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  const url = new URL(request.url);
  // Next can rebuild request.url with its internal hostname. The validated
  // Host header carries the local address the Connect tab actually opened.
  const publicUrl = new URL(url.protocol + "//" + (request.headers.get("host") || url.host));
  const origin = request.headers.get("origin");
  const nonce = request.headers.get("x-copilot-connect") || "";
  if (!["127.0.0.1", "localhost", "[::1]"].includes(publicUrl.hostname)
    || request.headers.get("sec-fetch-site") === "cross-site"
    || origin && origin !== publicUrl.origin
    || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(nonce)) {
    return Response.json({ error: "Connect through the local Career Ops tab." }, { status: 403, headers });
  }
  const file = env.CAREER_OPS_COPILOT_TOKEN_FILE || path.resolve(root, "..", "jobsearch", ".bridge-token");
  try {
    if (fs.statSync(file).size > 512) throw new Error("invalid credential file");
    const token = fs.readFileSync(file, "utf8").trim();
    if (!token || token.length > 256 || /\s/.test(token)) throw new Error("invalid credential file");
    return Response.json({ url: "http://127.0.0.1:8766", token }, { headers });
  } catch (error) {
    return Response.json({ error: error.code === "ENOENT" ? "Start the Jobsearch bridge, then connect again." : "The local bridge credential could not be read." }, { status: 503, headers });
  }
}
