/**
 * copilot-data.mjs — what the browser Copilot fills application forms with.
 *
 * Read from config/profile.yml and cv.md, never guessed: a value that is not
 * there comes back empty, and the Copilot leaves the field for the user.
 */

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DASH = /\s+[—–-]{1,2}\s+/;

const str = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const plain = (s) => s.replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();

/** "March 2021" | "03/2021" | "2021" → { year, month? }, or null. */
export function parseMonth(text) {
  const t = str(text);
  let m = /^([A-Za-z]{3,9})\.?\s+((?:19|20)\d{2})$/.exec(t);
  if (m) {
    const month = MONTHS.findIndex((name) => name.startsWith(m[1].toLowerCase())) + 1;
    return month ? { year: Number(m[2]), month } : null;
  }
  m = /^(\d{1,2})\/((?:19|20)\d{2})$/.exec(t);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return { year: Number(m[2]), month: Number(m[1]) };
  m = /^((?:19|20)\d{2})$/.exec(t);
  return m ? { year: Number(m[1]) } : null;
}

/** "March 2021 - Present" → { start, end, current }. */
export function parsePeriod(text) {
  const parts = plain(str(text)).split(/\s*(?:[—–-]|\bto\b)\s*/i).filter(Boolean);
  if (parts.length !== 2) return null;
  const start = parseMonth(parts[0]);
  if (!start) return null;
  if (/^(present|current|now|ongoing)$/i.test(parts[1])) return { start, end: null, current: true };
  const end = parseMonth(parts[1]);
  return end ? { start, end, current: false } : null;
}

/** The lines under one `## ` heading of cv.md. */
function section(markdown, names) {
  const lines = markdown.split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s/.test(l) && names.includes(l.replace(/^##\s+/, "").trim().toLowerCase()));
  if (at < 0) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => /^##?\s/.test(l));
  return end < 0 ? rest : rest.slice(0, end);
}

/** Jobs in cv.md order: `### Company — Location`, `**Title**`, period, bullets. */
export function parseExperience(markdown) {
  const jobs = [];
  let job = null;
  for (const line of section(str(markdown), ["work experience", "experience", "professional experience", "employment"])) {
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading) {
      const parts = plain(heading[1]).split(DASH);
      job = { company: parts[0], location: parts.slice(1).join(" — "), title: "", start: null, end: null, current: false, description: "" };
      jobs.push(job);
      continue;
    }
    if (!job || !line.trim()) continue;
    const period = parsePeriod(line);
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    const bold = /^\*\*([^*]+)\*\*\s*$/.exec(line.trim());
    if (period && !job.start) Object.assign(job, period);
    else if (bold && !job.title) job.title = bold[1].trim();
    else if (bullet) job.description += `${job.description ? "\n" : ""}• ${plain(bullet[1])}`;
  }
  return jobs.filter((j) => j.company && j.title);
}

/**
 * Education lines. `- Degree, Subject | School | 2010-2013` is split into fields;
 * any other layout keeps only its text, for copying.
 */
export function parseEducation(markdown) {
  return section(str(markdown), ["education"]).map((l) => plain(l.replace(/^\s*(?:[-*]|###)\s+/, ""))).filter(Boolean).map((text) => {
    const parts = text.split("|").map((p) => p.trim());
    const period = parts.length === 3 ? parsePeriod(parts[2]) : null;
    if (!period) return { text, degree: "", major: "", school: "", start: null, end: null };
    const comma = parts[0].indexOf(",");
    return {
      text,
      degree: comma < 0 ? parts[0] : parts[0].slice(0, comma).trim(),
      major: comma < 0 ? "" : parts[0].slice(comma + 1).trim(),
      school: parts[1],
      start: period.start,
      end: period.end,
    };
  });
}

/**
 * @param {unknown} profileDoc parsed config/profile.yml
 * @param {string} cv cv.md
 */
export function copilotData(profileDoc, cv) {
  const root = obj(profileDoc);
  const c = obj(root.candidate);
  const loc = obj(root.location);
  const name = str(c.full_name);
  const words = name.split(/\s+/).filter(Boolean);
  const experience = parseExperience(cv);
  const now = experience.find((j) => j.current);
  const notice = obj(root.cover_letter).notice_period_days;
  const answers = {
    full_name: name,
    // Two words split one way only. With more, which are the surname is a guess.
    first_name: words.length === 2 ? words[0] : "",
    last_name: words.length === 2 ? words[1] : "",
    email: str(c.email),
    phone: str(c.phone),
    city: str(loc.city),
    country: str(loc.country),
    linkedin: str(c.linkedin),
    github: str(c.github),
    website: str(c.portfolio_url),
    twitter: str(c.twitter),
    notice_period: Number.isInteger(notice) && notice > 0 ? `${notice} days` : "",
    current_company: now ? now.company : "",
    current_title: now ? now.title : "",
  };
  const authorized = Array.isArray(loc.authorized_in) ? loc.authorized_in.map(str).filter(Boolean) : [];
  return {
    version: 1,
    answers,
    eligibility: { authorizedIn: authorized, needsSponsorship: typeof loc.needs_sponsorship === "boolean" ? loc.needs_sponsorship : null },
    experience,
    education: parseEducation(cv),
  };
}
