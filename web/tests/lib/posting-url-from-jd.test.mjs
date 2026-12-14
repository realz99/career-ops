// The saved pasted JD's capture header is the only place its advert URL lives.
// Reading it must stay strict: the value is used to complete a Pipeline inbox
// row, and a loose match could check off the wrong advert.
//
// Run (from web/):  node --test tests/lib/posting-url-from-jd.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { postingUrlFromJdText } from "../../src/lib/posting-url-from-jd.mjs";

test("reads the bold capture-header URL", () => {
  const jd = `# Platform Engineer — Fixture Labs\n\n- **Company:** Fixture Labs\n- **URL:** https://example.com/jobs/42?ref=board\n\n## Job description\nText.`;
  assert.equal(postingUrlFromJdText(jd), "https://example.com/jobs/42?ref=board");
});

test("accepts an unbolded URL header and leading whitespace", () => {
  assert.equal(
    postingUrlFromJdText("  URL:   http://example.com/jobs/7  \n\nbody"),
    "http://example.com/jobs/7",
  );
});

test("rejects a non-http scheme", () => {
  assert.equal(postingUrlFromJdText("- **URL:** javascript:alert(1)\n"), "");
});

test("rejects a URL with a pipe because it would split a pipeline row", () => {
  assert.equal(postingUrlFromJdText("- **URL:** https://example.com/a|b\n"), "");
});

test("ignores a URL-looking line that is not the labelled header", () => {
  assert.equal(postingUrlFromJdText("Apply at https://example.com/jobs/42\n"), "");
  assert.equal(postingUrlFromJdText(""), "");
  assert.equal(postingUrlFromJdText(null), "");
});
