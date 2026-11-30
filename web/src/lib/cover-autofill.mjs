import { readMachineSummary } from "./machine-summary.mjs";

const TITLE = /^#\s+Evaluation:\s+(.+?)\s+(?:—|--|–|-)\s+(.+)$/m;

function reportKeywords(report) {
  const section = String(report).match(/^## Keywords extracted\s*\n([\s\S]*?)(?=^##\s)/m)?.[1] ?? "";
  return section
    .split("\n")
    .map((line) => line.match(/^\s*-\s+(.+?)\s*$/)?.[1]?.trim())
    .filter(Boolean);
}

function sentenceList(items) {
  const values = items.filter(Boolean);
  if (values.length < 2) return values[0] ?? "evidence-led delivery";
  return `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;
}

function pick(keywords, patterns, fallback) {
  const selected = [];
  for (const pattern of patterns) {
    const match = keywords.find((keyword) => pattern.test(keyword) && !selected.includes(keyword));
    if (match) selected.push(match);
  }
  return selected.length ? selected : fallback;
}

export function buildCoverAutofill(report) {
  const title = String(report).match(TITLE);
  const company = title?.[1]?.trim() || "the organisation";
  const role = title?.[2]?.trim() || "this role";
  const summary = readMachineSummary(report);
  const strengths = summary?.strengths?.slice(0, 3) ?? [];
  const keywords = reportKeywords(report);
  const mission = pick(
    keywords,
    [/digital inclusion/i, /digital skills/i, /digital participation/i, /monitoring and evaluation/i],
    ["evidence-led service improvement", "programme evaluation"],
  );
  const methods = pick(
    keywords,
    [/survey findings/i, /evaluation frameworks/i, /theories of change/i, /research questions/i, /evidence synthesis/i],
    ["structured analysis", "evidence synthesis"],
  );
  const delivery = pick(
    keywords,
    [/external evaluation partner/i, /commissioned research/i, /briefing notes/i, /policy development/i, /large datasets/i],
    ["stakeholder decisions", "clear recommendations"],
  );
  const proof = strengths.length
    ? sentenceList(strengths.slice(0, 2).map((item) => item.replace(/[.]$/, "")))
    : "survey design and programme evaluation";
  const partner = delivery.find((item) => /partner/i.test(item)) || "external partners";
  const writtenOutput = delivery.find((item) => /briefing|report/i.test(item)) || "short written updates";
  const partnerPhrase = /^external evaluation partner$/i.test(partner) ? "the external evaluation partner" : partner;
  const writtenOutputLead = writtenOutput[0].toUpperCase() + writtenOutput.slice(1);

  return {
    why: `The ${role} role brings together ${sentenceList(mission.slice(0, 2))}, which is close to work I already do. My experience includes ${proof}. I want to bring that experience to work that shapes policy and delivery decisions at ${company}.`,
    problem: `The immediate problem is giving policy and delivery teams a clear view of who is being reached, what is working and where programmes need to change. I can help turn ${sentenceList(methods.slice(0, 2))} into practical recommendations that programme owners can use.`,
    approach: `My first step would be to meet policy, delivery and evaluation colleagues and agree which decisions the work needs to support. I would review the data and survey design, map the theory of change and agree responsibilities with ${partnerPhrase}. ${writtenOutputLead} would put early findings and data limitations in front of programme owners while there is still time to change course.`,
    tone: "mirror",
  };
}
