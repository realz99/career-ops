import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pdfDownloadHref, pdfRevealHref } from "../../src/lib/cv-pdf-query.mjs";

test("download keeps the view query and adds download=1", () => {
  assert.equal(
    pdfDownloadHref("/api/cv-pdf?n=12&company=Acme"),
    "/api/cv-pdf?n=12&company=Acme&download=1",
  );
  assert.equal(
    pdfDownloadHref("/api/cv-pdf?n=12&kind=cover"),
    "/api/cv-pdf?n=12&kind=cover&download=1",
  );
});

test("reveal keeps the view query on the reveal route", () => {
  assert.equal(
    pdfRevealHref("/api/cv-pdf?n=12&company=Northwind&kind=cover"),
    "/api/cv-reveal?n=12&company=Northwind&kind=cover",
  );
});

test("the report, the studio, and the checklist keep the view link and add download and reveal", () => {
  const root = new URL("../../src/", import.meta.url);
  const pdf = readFileSync(new URL("./components/generate-pdf-button.tsx", root), "utf8");
  const studio = readFileSync(new URL("./components/cv-studio/cv-studio.tsx", root), "utf8");
  const checklist = readFileSync(new URL("./components/apply-checklist.tsx", root), "utf8");
  const actions = readFileSync(new URL("./components/cv-pdf-file-actions.tsx", root), "utf8");
  for (const src of [pdf, studio, checklist]) assert.match(src, /CvPdfFileActions/);
  assert.match(actions, /Download PDF/);
  assert.match(actions, /Show in Finder/);
  assert.match(actions, /title="Reveal the file"/);
  assert.match(actions, /pdfDownloadHref\(viewHref\)/);
  assert.match(pdf, /View tailored CV/);
  assert.match(studio, /Open \{save\.pdf\}/);
  assert.match(checklist, /href=\{file\.downloadHref\}/);
  assert.match(checklist, />\s*View\s*</);
});

test("the view link asks for the report, not the row the page is addressed by", async () => {
  const { cvPdfViewHref } = await import("../../src/lib/cv-pdf-query.mjs");
  // Row 4 links report 005: asking for n=4 fetched report 4's CV (404 here, and
  // another role's file when that report has one).
  // The report number is exact; the company is not repeated on the link,
  // so a tracker label rename cannot refuse the role its own CV.
  assert.equal(cvPdfViewHref({ application: "4", reportNum: 5, company: "OFGEM" }), "/api/cv-pdf?n=5");
  assert.equal(cvPdfViewHref({ application: "4", reportNum: null, company: "OFGEM" }), "/api/cv-pdf?application=4");
  assert.equal(cvPdfViewHref({ company: "Acme & Co" }), "/api/cv-pdf?company=Acme+%26+Co");
  assert.equal(cvPdfViewHref({}), "/api/cv-pdf");
});

test("the report page hands the View link the report number it resolved", () => {
  const root = new URL("../../src/", import.meta.url);
  const pdf = readFileSync(new URL("./components/generate-pdf-button.tsx", root), "utf8");
  const report = readFileSync(new URL("./components/report-view.tsx", root), "utf8");
  assert.match(pdf, /cvPdfViewHref\(\{ application: n, reportNum, company \}\)/);
  assert.match(report, /<GeneratePdfButton n=\{id\} reportNum=\{reportNum\}/);
});
