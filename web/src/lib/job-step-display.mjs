import { isFencingNotice } from "./cli-fencing.mjs";

const TOOL_LABELS = Object.freeze({
  WebFetch: "Reading the posting",
  WebSearch: "Checking public context",
  Read: "Reading application evidence",
  Glob: "Finding application files",
  Grep: "Finding relevant evidence",
  Write: "Writing the result",
  Edit: "Updating the result",
  NotebookEdit: "Updating the result",
  TodoWrite: "Planning the draft",
  Task: "Working on the draft",
});

function toolLabel(label, kind) {
  if (label === "Bash") return kind === "cover" ? "Reading application evidence" : "Running a local task";
  return TOOL_LABELS[label] ?? `Using ${label}`;
}

/**
 * Keep the worker timeline useful for a person. Technical sandbox notices are
 * already surfaced by the worker card, and consecutive identical tool events
 * describe one phase rather than separate user-visible steps.
 */
export function displayJobSteps(steps, kind) {
  const result = [];
  for (const step of Array.isArray(steps) ? steps : []) {
    if (!step || isFencingNotice(step.label)) continue;
    if (step.kind === "status" && ["Starting…", "Agent ready", "Agent working"].includes(step.label)) continue;
    const label = step.kind === "tool" ? toolLabel(step.label, kind) : step.label;
    const existingTool = step.kind === "tool" ? result.find((entry) => entry.kind === "tool" && entry.label === label) : undefined;
    if (existingTool) {
      existingTool.count += 1;
    } else {
      result.push({ ...step, label, count: 1 });
    }
  }
  return result;
}
