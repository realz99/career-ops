import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { confirmationFile, confirmationPath } from "../../src/lib/confirmation-path.mjs";

test("confirmation files use the canonical padded report number", () => {
  assert.equal(confirmationFile("6"), ".career-ops-web/cv-studio/006.confirmed.json");
  assert.equal(confirmationFile("006"), ".career-ops-web/cv-studio/006.confirmed.json");
  assert.equal(confirmationFile(18), ".career-ops-web/cv-studio/018.confirmed.json");
  assert.equal(
    confirmationPath("/data", "6"),
    path.join("/data", ".career-ops-web", "cv-studio", "006.confirmed.json"),
  );
});
