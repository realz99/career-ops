import assert from "node:assert/strict";
import { test } from "node:test";

import { fileBelongsToCompany } from "../../src/lib/cv-pdf-file.ts";
import { sameCompanyName } from "../../src/lib/apply/cv-match.mjs";

// A report number is global. `?n=1&company=OFGEM` served DSIT's CV until the
// route checked the file it was about to serve against the company it was
// asked for; a mismatch must be a 404, never another employer's document.
test("a file only answers for the company it was written for", () => {
  const ofgemCv = "cv-olu-abari-006-ofgem-2026-12-03.pdf";
  const dsitCv = "cv-olu-abari-001-department-for-science-innovation-technology-2026-11-27-edited.pdf";
  assert.equal(fileBelongsToCompany(ofgemCv, "OFGEM", "cv"), true);
  assert.equal(fileBelongsToCompany(dsitCv, "OFGEM", "cv"), false);
  assert.equal(fileBelongsToCompany(ofgemCv, "DSIT", "cv"), false);
  // Standard-layout names carry the company slug after the report number.
  assert.equal(fileBelongsToCompany("006-ofgem-cv-olu-abari-2026-12-03.pdf", "OFGEM", "cv"), true);
  assert.equal(fileBelongsToCompany("001-dsit-cover-olu-abari-2026-11-27.pdf", "OFGEM", "cover"), false);
  assert.equal(fileBelongsToCompany("006-ofgem-cover-olu-abari-2026-12-03.pdf", "OFGEM", "cover"), true);
});

test("an empty or unknown company never matches a file", () => {
  assert.equal(fileBelongsToCompany("cv-olu-abari-006-ofgem-2026-12-03.pdf", "", "cv"), false);
  assert.equal(fileBelongsToCompany("cv-olu-abari-006-ofgem-2026-12-03.pdf", "—", "cv"), false);
});

// A tracker row renamed after its CV was generated ("OFGEM" -> "OFGEM Ltd")
// must keep its own View link; a different employer must never pass.
test("a renamed or shortened label still names its own employer", () => {
  assert.equal(sameCompanyName("OFGEM", "OFGEM Ltd"), true);
  assert.equal(sameCompanyName("Department for Science, Innovation and Technology", "department for science innovation and technology"), true);
  assert.equal(sameCompanyName("OFGEM", "DSIT"), false);
  // A shorter label is a different employer: Acme must not claim Acme Bank.
  assert.equal(sameCompanyName("Acme Bank", "Acme"), false);
  assert.equal(sameCompanyName("Acme", "Acme Corp"), true);
  assert.equal(sameCompanyName("", "OFGEM"), false);
});
