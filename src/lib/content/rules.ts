// The content self-check's code half (13.2): Abhinav's hard rules, checked without a model.
// A post that breaks one is rewritten once, then held (its slot stays empty).

import { AI_WORDS, OFFER_BANS } from "../checks";

export type Platform = "x" | "linkedin";

const has = (t: string, w: string) => new RegExp(`(?<![a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(t);

// Words the X style guide bans on top of the AI words (section 6 and 10 of x_style.md).
const STYLE_BANS = ["however", "that being said", "insane", "game-changing"];
// "linkedin posts" and "newsletter" are banned only as the thing Unmuted sells (spec 2); a post about
// LinkedIn may say them. The model check catches selling Unmuted that way.
const POST_OFFER_BANS = OFFER_BANS.filter((w) => !["linkedin posts", "newsletter"].includes(w));

const RULES: { test: RegExp; problem: string }[] = [
  // Never build in public (13.2): no revenue, client count or progress.
  { test: /\b(my|our)\s+(revenue|mrr|arr|income|profit|client count|retainers?|pipeline value)\b/i, problem: "build in public: Abhinav's own revenue or numbers" },
  { test: /\b(i|we)\s+(just\s+)?(hit|crossed|made|closed|signed|reached|booked)\s+(\$?\d|our first|my first)/i, problem: "build in public: Abhinav's own progress" },
  { test: /\b(i|we)\s+(now\s+)?(have|work with|manage)\s+\d+\s+(paying\s+)?(clients|founders|customers)\b/i, problem: "build in public: client count" },
  { test: /\b(mrr|arr)\b.*\b(this month|last month|we|i)\b/i, problem: "build in public: revenue talk" },
  // The Yousef testimonial only ever as the pinned post; never a client name; never Influensal.
  { test: /\b(yousef|vendo|gradon|influensal)\b/i, problem: "names the testimonial client or Influensal" },
  // No rewrites or breakdowns of other founders' posts (13.2, 13.2a).
  // Only someone else's post: advice like "rewrite your first line" is fine.
  { test: /\b(rewrote|rewrite|rewriting|rewritten|broke down|breaking down|breakdown of|tore down|teardown of)\s+(someone|another|other|a viral|this viral|their|his|her|[a-z]+'s)\b[^.\n]{0,30}\b(post|thread|video|tweet)s?\b/i, problem: "rewrites or breaks down someone else's post" },
  { test: /(^|\s)@\w{2,}/, problem: "tags an account" },
  // No client screenshots, and nothing that needs Abhinav on video or audio.
  { test: /\bscreenshots?\b/i, problem: "a screenshot post" },
  { test: /\b(watch|listen to|hear)\s+(my|this|the)\s+(video|clip|voice note|podcast|loom|recording)\b/i, problem: "needs a video or audio of Abhinav" },
  { test: /\b(video|clip|loom|voice note)\s+(below|attached|in (the )?(comments?|replies))\b/i, problem: "needs a video or audio of Abhinav" },
  { test: /\b(i recorded|i filmed|on my camera|my voice note)\b/i, problem: "needs a video or audio of Abhinav" },
  { test: /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|io|ai|co)\/\S+/i, problem: "contains a link" },
];

/** Numbers that need a source: anything with %, $, x, k, m, a time, or above 12. Small counts are free. */
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\$?\d[\d,]*(?:\.\d+)?(?::\d\d)?\s?(?:%|x\b|k\b|m\b|b\b|am\b|pm\b)?/gi)) {
    const raw = m[0].trim();
    const plain = raw.replace(/[$,\s]/g, "").toLowerCase();
    if (/^\d+$/.test(plain) && Number(plain) <= 60) continue;   // everyday counts (3 posts, 30 days) are fine in a scene
    out.push(plain);
  }
  return out;
}

const normNums = (t: string) => t.toLowerCase().replace(/(\d),(\d)/g, "$1$2").replace(/\$\s?/g, "").replace(/(\d)\s+(%|x\b|k\b|am|pm)/g, "$1$2");

/** Numbers in the post that don't appear in its cited sources, kept exactly as written there. */
export function unsourcedNumbers(text: string, sources: string): string[] {
  const src = normNums(sources);
  return [...new Set(numbersIn(text))].filter((n) => !src.includes(n) && !src.includes(n.replace(/(%|x|k|m|b|am|pm)$/, "")));
}

/** Every rule a post breaks, as plain problems. Empty means it passes the code half. */
export function codeCheck(p: { platform: Platform; kind: string; body: string }, sources: string, opts: { magnetOffer: boolean } = { magnetOffer: false }): string[] {
  const t = p.body ?? "";
  const problems: string[] = [];
  if (!t.trim()) return ["empty"];
  if (/[–—]/.test(t)) problems.push("em or en dash");
  if (/;/.test(t)) problems.push("semicolon");
  if (/!/.test(t)) problems.push("exclamation mark");
  if (/(^|\s)#[a-z]\w*/i.test(t)) problems.push("hashtag");
  if (/\p{Extended_Pictographic}/u.test(t)) problems.push("emoji");
  // Posts may say "here's what" or "here's how" (Abhinav, Dec 15). Emails keep the full list.
  const POST_OK = new Set(["here's what", "here's how", "here's why"]);
  for (const w of [...AI_WORDS.filter((x) => !POST_OK.has(x)), ...STYLE_BANS]) if (has(t, w)) problems.push(`AI-sounding word "${w}"`);
  for (const w of POST_OFFER_BANS) if (has(t, w)) problems.push(`banned offer wording "${w}"`);
  for (const r of RULES) if (r.test.test(t)) problems.push(r.problem);
  if (!opts.magnetOffer && /\bcomment\s+["“']?[A-Z]{3,}["”']?/.test(t)) problems.push("asks for a keyword comment, but the plan page offer is off");
  const missing = unsourcedNumbers(t, sources);
  if (missing.length) problems.push(`numbers with no source: ${missing.slice(0, 4).join(", ")}`);

  if (p.platform === "x") {
    // All lowercase except acronyms (AI, YC, CEO) and the odd shouted word.
    const capped = (t.match(/\b[A-Z][a-z]+\b/g) ?? []).filter((w) => !["I"].includes(w));
    if (capped.length) problems.push(`not lowercase: ${[...new Set(capped)].slice(0, 3).join(", ")}`);
    const words = (t.match(/\S+/g) ?? []).length;
    const lines = t.split("\n").filter((l) => l.trim()).length;
    const small = lines <= 2 && t.length <= 280;
    if (!small && (words < 30 || words > 170)) problems.push(`length: ${words} words (1 to 2 lines, or about 80 to 150 words)`);
    if (t.split("\n").some((l) => (l.match(/\S+/g) ?? []).length > 28)) problems.push("a line too long to read at a glance");
  } else {
    const n = t.length;
    if (n < 1300 || n > 2200) problems.push(`length: ${n} characters (LinkedIn needs 1,300 to 2,200)`);
  }
  return problems;
}
