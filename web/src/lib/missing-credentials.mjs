import { readMachineSummary } from "./machine-summary.mjs";

const CREDENTIAL = /\b(?:certificat(?:e|ion|ed)?|qualification|degree|diploma|accredit(?:ation|ed)?|licen[cs]e|membership|professional body|chartered|PRINCE2|ITIL|BCS|PMP|APM|MSP|MoR|TOGAF|CISSP|CISM|CIPD|ACCA|CIMA|ACA|Scrum Master|Six Sigma|AWS|Azure|GCP|Cisco)\b/i;

/** Missing formal credentials explicitly named by the evaluation. */
export function missingCredentials(report) {
  const summary = readMachineSummary(report);
  if (!summary) return [];
  const requirements = summary.requirements
    .filter((item) => item.match.toLowerCase() === "missing" && CREDENTIAL.test(item.requirement))
    .map((item) => item.requirement);
  const gaps = summary.softGaps.filter((item) => CREDENTIAL.test(item));
  return [...new Set([...requirements, ...gaps])].slice(0, 8);
}

