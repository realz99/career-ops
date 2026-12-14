import { test } from "node:test";
import assert from "node:assert/strict";
import { copilotFileList } from "../../src/lib/copilot-files.mjs";
import { decodeId } from "../../src/lib/document-id.mjs";

const APPS = [
  { n: "4", company: "OFGEM", role: "Digital Delivery Manager", report: "[005](../reports/005-ofgem-2026-11-29.md)", url: "https://ofgem.example/1" },
  { n: "6", company: "OFGEM", role: "Information Management Specialist", report: "[006](../reports/006-ofgem-2026-12-03.md)", url: "" },
];

test("one entry per role: the manifest's current CV, not every regeneration", () => {
  const documents = [
    { filename: "cv-olu-abari-006-ofgem-2026-12-03.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-2026-12-03-edited.pdf", kind: "cv", reportId: null },
    { filename: "cv-olu-abari-005-ofgem-2026-12-03-edited.pdf", kind: "cv", reportId: "005" },
    { filename: "cv-olu-abari-005-ofgem-2026-12-02.pdf", kind: "cv", reportId: null },
  ];
  const files = copilotFileList(documents, APPS);
  assert.deepEqual(files.map((f) => f.name), [
    "cv-olu-abari-006-ofgem-2026-12-03.pdf",
    "cv-olu-abari-005-ofgem-2026-12-03-edited.pdf",
  ]);
  assert.deepEqual(files.map((f) => f.role), ["Information Management Specialist", "Digital Delivery Manager"]);
  assert.equal(files[1].company, "OFGEM");
  assert.equal(decodeId(files[0].id), "cv-olu-abari-006-ofgem-2026-12-03.pdf");
});

test("a report label that names another number does not steal a role", () => {
  const applications = [
    { n: "3", company: "Initech", role: "Analyst", report: "" },
    { n: "29", company: "Globex", role: "Engineer", report: "[5](../reports/006-globex.md)" },
  ];
  const [file] = copilotFileList([{ filename: "cv-globex-006.pdf", kind: "cv", reportId: "006" }], applications);
  assert.equal(file.company, "Globex");
  assert.equal(file.role, "Engineer");
});

test("a workspace with no manifest keeps every classified document", () => {
  const documents = [
    { filename: "cv-acme-1.pdf", kind: "cv", reportId: null },
    { filename: "acme-cover.pdf", kind: "cover", reportId: null },
    { filename: "notes.pdf", kind: "unknown", reportId: null },
  ];
  const files = copilotFileList(documents, APPS);
  assert.deepEqual(files.map((f) => f.name), ["cv-acme-1.pdf", "acme-cover.pdf"]);
  assert.deepEqual(files.map((f) => f.company), ["", ""]);
});

test("a hand-edited manifest naming two files for one role still yields one entry, the newest", () => {
  const documents = [
    { filename: "cv-olu-abari-006-ofgem-2026-12-04.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-2026-12-03.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-cover-2026-12-04.pdf", kind: "cover", reportId: "006" },
  ];
  const files = copilotFileList(documents, APPS);
  assert.deepEqual(files.map((f) => f.name), [
    "cv-olu-abari-006-ofgem-2026-12-04.pdf",
    "cv-olu-abari-006-ofgem-cover-2026-12-04.pdf",
  ]);
});

test("a file the manifest does not name is not offered beside the role's current CV", () => {
  const documents = [
    { filename: "cv-olu-abari-006-ofgem-2026-12-03.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-cli-render.pdf", kind: "cv", reportId: null },
  ];
  const files = copilotFileList(documents, APPS);
  assert.deepEqual(files.map((f) => f.name), ["cv-olu-abari-006-ofgem-2026-12-03.pdf"]);
});

test("the manifest decides which file a role's entry is, not mtime", () => {
  // A hand-edited manifest can name two rows for one report. The panel must
  // offer the file ?n=<report> opens, or the two disagree about one role's CV.
  const documents = [
    { filename: "cv-olu-abari-006-ofgem-2026-12-04.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-2026-12-03.pdf", kind: "cv", reportId: "006" },
  ];
  const manifest = new Map([["cv:006", "cv-olu-abari-006-ofgem-2026-12-03.pdf"]]);
  const files = copilotFileList(documents, APPS, manifest);
  assert.deepEqual(files.map((f) => f.name), ["cv-olu-abari-006-ofgem-2026-12-03.pdf"]);
});

test("a CV the manifest never recorded stays attachable, with no role claimed", () => {
  const documents = [
    { filename: "cv-olu-abari-006-ofgem-2026-12-03.pdf", kind: "cv", reportId: "006" },
    // A CLI render without --report carries no report token: it is a real CV,
    // not a superseded copy of report 6's.
    { filename: "cv-olu-abari-ofgem-2026-12-04.pdf", kind: "cv", reportId: null },
    // A superseded copy of report 6's CV does carry the token, so it is out.
    { filename: "cv-olu-abari-006-ofgem-2026-12-02.pdf", kind: "cv", reportId: null },
  ];
  const files = copilotFileList(documents, APPS, new Map([["cv:006", "cv-olu-abari-006-ofgem-2026-12-03.pdf"]]));
  assert.deepEqual(files.map((f) => f.name), [
    "cv-olu-abari-006-ofgem-2026-12-03.pdf",
    "cv-olu-abari-ofgem-2026-12-04.pdf",
  ]);
  assert.equal(files[1].company, "");
  assert.equal(files[1].role, "");
});

test("a manifest whose files cannot be named still refuses superseded copies", () => {
  const documents = [
    { filename: "cv-olu-abari-006-ofgem-2026-12-04.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-2026-12-03.pdf", kind: "cv", reportId: "006" },
    { filename: "cv-olu-abari-006-ofgem-2026-12-02.pdf", kind: "cv", reportId: null },
  ];
  const files = copilotFileList(documents, [], new Map());
  assert.deepEqual(files.map((f) => f.name), ["cv-olu-abari-006-ofgem-2026-12-04.pdf"]);
});
