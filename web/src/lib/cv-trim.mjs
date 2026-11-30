/**
 * cv-trim.mjs — shorten a tailored CV payload that ran over its page budget.
 *
 * It only removes whole sentences, bullets and list items. It writes no text, so a
 * trimmed CV cannot claim anything the untrimmed one did not. Roles, employers,
 * dates, education and certifications are never removed.
 */
export const MAX_TRIM_ATTEMPTS = 3;

// Per attempt: summary sentences, bullets to drop, bullets kept in older roles
// (third role onward), in the two latest roles, competencies, items per skill list.
const LEVELS = [
  { summary: 3, drop: 2, older: 4, recent: 8, competencies: 8, skills: Infinity },
  { summary: 2, drop: 4, older: 2, recent: 6, competencies: 6, skills: 8 },
  { summary: 2, drop: 6, older: 1, recent: 4, competencies: 6, skills: 6 },
];

const STOP = new Set("about after also been their there these they this that with will from have which your into across such other where when while would should could more than work working role team".split(" "));
const words = (text) => String(text ?? "").toLowerCase().match(/[a-z][a-z+#.-]{3,}/g)?.map((w) => w.replace(/[.-]+$/, "")).filter((w) => !STOP.has(w)) ?? [];

/** Distinct words a bullet shares with the advert. */
function relevance(text, advert) {
  return new Set(words(text).filter((w) => advert.has(w))).size;
}

/** The `keep` most relevant items, in their original order. A tie keeps the earlier one. */
function keepBest(items, keep, advert) {
  if (items.length <= keep) return items;
  const ranked = items.map((item, i) => ({ i, score: relevance(item, advert) })).sort((a, b) => b.score - a.score || a.i - b.i);
  const kept = new Set(ranked.slice(0, keep).map((r) => r.i));
  return items.filter((_, i) => kept.has(i));
}

/** A credential outside certifications[] (a skill or a competency) also stays. */
const CREDENTIAL = /certificat|\bBCS\b/i;

/**
 * @param {Record<string, any>} payload JSON Input Schema payload; not modified.
 * @param {number} attempt 1-based.
 * @param {string} advertText
 * @param {string[]} [locked] lowercased section names that must stay verbatim.
 * @returns {{ payload: Record<string, any>, removed: string[] }}
 */
export function trimCvPayload(payload, attempt, advertText, locked = []) {
  const level = LEVELS[Math.min(Math.max(attempt, 1), MAX_TRIM_ATTEMPTS) - 1];
  const advert = new Set(words(advertText));
  const out = { ...payload };
  const removed = [];
  const free = (name) => !locked.some((l) => l.includes(name) || String(payload.sections?.[name] ?? "").toLowerCase() === l);

  if (free("summary") && typeof payload.summary === "string") {
    const sentences = payload.summary.trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
    if (sentences.length > level.summary) {
      out.summary = sentences.slice(0, level.summary).join(" ");
      removed.push(`${sentences.length - level.summary} summary sentence(s)`);
    }
  }

  if (free("experience") && Array.isArray(payload.experience)) {
    const roles = payload.experience.map((r) => (Array.isArray(r?.bullets) ? { ...r, bullets: [...r.bullets] } : r));
    const before = roles.reduce((n, r) => n + (r?.bullets?.length ?? 0), 0);
    const protectedBullet = (b) => CREDENTIAL.test(String(b));
    roles.forEach((r, i) => {
      if (!Array.isArray(r?.bullets)) return;
      const keep = Math.max(1, i < 2 ? level.recent : level.older);
      const best = new Set(keepBest(r.bullets, keep, advert));
      r.bullets = r.bullets.filter((b) => best.has(b) || protectedBullet(b));
    });
    // Then the least relevant of what is left, older roles first, one bullet per role always kept.
    const dropped = () => before - roles.reduce((n, r) => n + (r?.bullets?.length ?? 0), 0);
    while (dropped() < level.drop) {
      let worst = null;
      roles.forEach((r, role) => (r?.bullets ?? []).forEach((b, i) => {
        if (r.bullets.length <= 1 || protectedBullet(b)) return;
        const score = relevance(b, advert);
        if (!worst || score < worst.score || (score === worst.score && role >= worst.role)) worst = { role, i, score };
      }));
      if (!worst) break;
      roles[worst.role].bullets.splice(worst.i, 1);
    }
    if (dropped()) removed.push(`${dropped()} bullet(s)`);
    out.experience = roles;
  }

  if (free("competencies") && Array.isArray(payload.competencies)) {
    const best = new Set(keepBest(payload.competencies, level.competencies, advert));
    out.competencies = payload.competencies.filter((c) => best.has(c) || CREDENTIAL.test(String(c)));
    const cut = payload.competencies.length - out.competencies.length;
    if (cut) removed.push(`${cut} competency label(s)`);
  }

  if (free("skills") && Array.isArray(payload.skills)) {
    let cut = 0;
    out.skills = payload.skills.map((s) => {
      // A bracketed list ("Agile (Scrum, Kanban)") cannot be split on commas safely.
      const list = typeof s?.items === "string" && !/[()]/.test(s.items) ? s.items.split(/,\s*/) : s?.items;
      if (!Array.isArray(list) || !list.every((x) => typeof x === "string")) return s;
      const best = new Set(keepBest(list, level.skills, advert));
      const kept = list.filter((x) => best.has(x) || CREDENTIAL.test(x));
      cut += list.length - kept.length;
      return { ...s, items: typeof s.items === "string" ? kept.join(", ") : kept };
    });
    if (cut) removed.push(`${cut} skill(s)`);
  }
  return { payload: out, removed };
}
