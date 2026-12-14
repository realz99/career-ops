/**
 * The opaque id a document's filename travels under in a URL.
 *
 * One definition, because two lists hand out these ids — the Documents API and
 * the browser Copilot's file list — and a second base64url encoder is how they
 * stop agreeing on which file an id names.
 */

/** @param {string} filename @returns {string} */
export function encodeId(filename) {
  return Buffer.from(String(filename)).toString("base64url");
}

/** @param {string} id @returns {string} */
export function decodeId(id) {
  try {
    return Buffer.from(String(id), "base64url").toString("utf-8");
  } catch {
    return "";
  }
}
