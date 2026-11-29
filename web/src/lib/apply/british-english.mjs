// Normalise common US variants in generated prose. Context-dependent terms
// such as "program" and "license" are handled in the drafting prompt.
const SPELLINGS = Object.freeze({
  analyze: "analyse", analyzed: "analysed", analyzes: "analyses", analyzing: "analysing",
  behavior: "behaviour", behaviors: "behaviours", behavioral: "behavioural",
  center: "centre", centers: "centres", color: "colour", colors: "colours", favor: "favour", favorable: "favourable", favored: "favoured",
  customize: "customise", customized: "customised", customizing: "customising",
  emphasize: "emphasise", emphasized: "emphasised", emphasizing: "emphasising",
  honor: "honour", honors: "honours", labor: "labour", neighborhood: "neighbourhood",
  judgment: "judgement", modeled: "modelled", modeling: "modelling",
  optimize: "optimise", optimized: "optimised", optimizing: "optimising", optimization: "optimisation",
  organization: "organisation", organizations: "organisations", organizational: "organisational",
  organize: "organise", organized: "organised", organizing: "organising",
  prioritize: "prioritise", prioritized: "prioritised", prioritizing: "prioritising", prioritization: "prioritisation",
  realize: "realise", realized: "realised", realizing: "realising", realization: "realisation",
  recognize: "recognise", recognized: "recognised", recognizing: "recognising",
  specialize: "specialise", specialized: "specialised", specializing: "specialising", specialization: "specialisation",
  standardize: "standardise", standardized: "standardised", standardization: "standardisation",
  summarize: "summarise", summarized: "summarised", summarizing: "summarising",
  traveled: "travelled", traveling: "travelling", traveler: "traveller",
  utilization: "utilisation",
});

const VARIANTS = new RegExp(`\\b(?:${Object.keys(SPELLINGS).join("|")})\\b`, "gi");
const VERBATIM = /(?:https?:\/\/|www\.)[^\s<>]+|`[^`\n]+`|"[^"\n]+"|“[^”\n]+”|(?<![\p{L}\p{N}])'[^'\n]+'(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])‘[^’\n]+’(?![\p{L}\p{N}])/gu;

/** @param {string} text */
export function britishApplicationProse(text) {
  // Protect quoted titles, technical identifiers and links. Title-case terms
  // mid-sentence are usually names. A following capital also signals a title.
  let cursor = 0;
  let result = "";
  const rewrite = (segment) => segment.replace(VARIANTS, (word, offset) => {
    const lower = word.toLowerCase();
    if (word === lower) return SPELLINGS[lower];
    const index = cursor + offset;
    if (word === word.toUpperCase() || /^[ \t]+\p{Lu}/u.test(text.slice(index + word.length))) return word;
    if (index > 0 && !/(?:^|[.!?\n])\s*$/.test(text.slice(0, index))) return word;
    return SPELLINGS[lower].replace(/^./, (letter) => letter.toUpperCase());
  });
  for (const match of text.matchAll(VERBATIM)) {
    result += rewrite(text.slice(cursor, match.index)) + match[0];
    cursor = match.index + match[0].length;
  }
  return result + rewrite(text.slice(cursor));
}
