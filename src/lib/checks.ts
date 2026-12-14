// Code checks: the free skip checks from spec section 3 (run before any paid call),
// and the code half of the self-check from spec 6.1.
// Banned phrases ported from the old app's agent/check.py, plus spec v2 section 2 wording rules.

import { emailDomain, normCompany, normEmail, normLinkedin, normXHandle } from "./normalize";
import { inList, selectRows } from "./supabase";

// ---------- free skip checks (spec section 3) ----------

export type SkipInput = {
  founderId: string; company: string; domain: string | null; linkedinUrl: string | null; xUrl: string | null;
  email?: string | null; industry: string | null; bio: string;
};

/** Returns a reason to skip, or null. Costs nothing. */
export async function skipReason(s: SkipInput): Promise<{ reason: string; status: "do_not_contact" | "held" } | null> {
  const ors: string[] = [];
  const company = normCompany(s.company);
  if (company) ors.push(`company.eq.${encodeURIComponent(company)}`);
  if (s.domain) ors.push(`domain.eq.${encodeURIComponent(s.domain)}`);
  const li = normLinkedin(s.linkedinUrl);
  if (li) ors.push(`linkedin_url.eq.${encodeURIComponent(li)}`);
  const x = normXHandle(s.xUrl);
  if (x) ors.push(`x_handle.eq.${encodeURIComponent(x)}`);
  const em = normEmail(s.email);
  if (em) ors.push(`email.eq.${encodeURIComponent(em)}`, ...(emailDomain(em) ? [`domain.eq.${encodeURIComponent(emailDomain(em)!)}`] : []));
  if (ors.length) {
    const hits = await selectRows("do_not_contact", `select=reason&or=(${ors.join(",")})&limit=1`);
    if (hits.length) return { reason: `on do_not_contact (${hits[0].reason})`, status: "do_not_contact" };
  }

  // One founder per company: another founder from the same company already in play.
  const filters = [company ? `company.ilike.${encodeURIComponent(s.company)}` : "", s.domain ? `company_domain.eq.${encodeURIComponent(s.domain)}` : ""].filter(Boolean);
  if (filters.length) {
    const others = await selectRows("founders",
      `select=id,first_name,status&id=neq.${s.founderId}&or=(${filters.join(",")})&status=not.in.${inList(["held", "do_not_contact", "lost"])}`);
    if (others.length) return { reason: `co-founder ${others[0].first_name} is already ${others[0].status}`, status: "held" };
  }

  if ((s.industry ?? "").toLowerCase() === "consumer") return { reason: "skip: sells only to consumers", status: "held" };
  if (!s.linkedinUrl && !s.xUrl && s.bio.trim().length < 40) return { reason: "skip: no public footprint", status: "held" };
  return null;
}

// ---------- self-check, code half (spec 6.1) ----------

export type CheckResult = { check: string; pass: boolean; detail: string; onFail: "rewrite" | "hold" | "skip_email" | "none" };

const AI_WORDS = [
  "game-changer", "game changer", "revolutioniz", "revolutionis", "excited to", "thrilled", "humbled",
  "here's the thing", "unpopular opinion", "hot take", "delve", "leverage", "unlock", "elevate", "seamless",
  "supercharge", "empower", "journey", "here's why", "here's what", "here's how", "let me explain",
  "the truth is", "let that sink in", "dive into", "passionate about", "fast-paced world", "crucial",
  "pivotal", "robust", "landscape", "navigate", "foster", "testament", "additionally", "moreover", "furthermore",
  "the real problem is", "was never the hard part", "matters most to me",
];
// Spec section 2 wording rules: never describe Unmuted this way, never point at silence, no old terms.
const OFFER_BANS = [
  "linkedin writer", "ghostwrit", "content plan", "free content plan", "newsletter", "linkedin posts",
  "bumping this", "just following up", "did you see my email", "plans start at", "lock price",
  "price for life", "quarterly commitment", "influensal",
];
const AFTER_DEMO_DAY_BANS = [/\bdemo day\b/i, /\binvestors?\b/i, /\bround\b/i, /\bfundrais/i, /\braised?\b/i, /\braising\b/i, /\bvcs?\b/i];

const has = (text: string, phrase: string) => new RegExp(`(?<![a-z])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text);
const words = (t: string) => (t.match(/\S+/g) ?? []).length;

export type Written = {
  hook: { text: string; source_url: string; id: string } | null;
  thin_reason?: string;
  email_line: string | null; where: string | null; known_for: string;
  email_quote?: string | null; email_quote_id?: string | null;
  topics: { topic: string; from_id: string; their_line: string }[];
  audiences: { who: string; needs: string; where: string }[];
  video_ideas: { hook: string; covers: string; ids: string[] }[];
  posts: { text: string; ids: string[] }[];
  x_dm_topic: string | null; x_dm_source: string | null;
};

export function codeChecks(args: {
  w: Written; ids: Set<string>; group: "w27" | "after_demo_day";
  postRule: { count: number; min: number; max: number };
  companyFactIds: Set<string>; // facts about the company (product facts)
  theirIds: Set<string>;       // their own words (q ids) and facts about the founder
  messages: ReturnType<typeof import("./messages").buildMessages>;
  identity: { name: string; company: string; batch: string; ycNames: string[]; ycCompany: string; ycBatch: string };
  emailStatus: string;
}): CheckResult[] {
  const { w, ids, group, messages, identity } = args;
  const out: CheckResult[] = [];
  const push = (check: string, pass: boolean, detail: string, onFail: CheckResult["onFail"]) => out.push({ check, pass, detail: pass ? "" : detail, onFail });

  // 1. Every claim cites a fact id that exists.
  const cited: [string, string[]][] = [
    ["hook", w.hook ? [w.hook.id] : []],
    ...w.topics.map((t, i) => [`topic ${i + 1}`, [t.from_id]] as [string, string[]]),
    ...w.video_ideas.map((v, i) => [`video idea ${i + 1}`, v.ids] as [string, string[]]),
    ...w.posts.map((p, i) => [`post ${i + 1}`, p.ids] as [string, string[]]),
  ];
  const badIds = cited.flatMap(([where, list]) =>
    !list?.length ? [`${where} cites nothing`] : list.filter((id) => !ids.has(id)).map((id) => `${where} cites ${id}, which doesn't exist`));
  push("cites_real_fact_ids", badIds.length === 0, badIds.join("; "), "rewrite");

  // Shape: the spec's counts.
  const shape: string[] = [];
  if (w.topics.length !== 3) shape.push(`${w.topics.length} topics (need 3)`);
  if (w.video_ideas.length !== 2) shape.push(`${w.video_ideas.length} video ideas (need 2)`);
  const rule = args.postRule;
  if (w.posts.length !== rule.count) shape.push(`${w.posts.length} posts (need ${rule.count})`);
  if (w.audiences.length < 2 || w.audiences.length > 3) shape.push(`${w.audiences.length} audiences (need 2 or 3)`);
  w.posts.forEach((p, i) => { const n = words(p.text); if (n < rule.min || n > rule.max) shape.push(`post ${i + 1} is ${n} words (${rule.min} to ${rule.max})`); });
  push("shape_and_post_length", shape.length === 0, shape.join("; "), "rewrite");

  // Posts are built on their own words or story, with at most 2 product facts (Abhinav, Dec 14).
  const spine: string[] = [];
  w.posts.forEach((p, i) => {
    const list = p.ids ?? [];
    if (!list.some((id) => args.theirIds.has(id))) spine.push(`post ${i + 1} cites none of their own words or story`);
    const product = list.filter((id) => args.companyFactIds.has(id)).length;
    if (product > 2) spine.push(`post ${i + 1} uses ${product} product facts (2 at most)`);
  });
  push("posts_built_on_their_words", spine.length === 0, spine.join("; "), "rewrite");

  // Hook exists (no hook = nothing specific in their own words).
  push("has_specific_hook", !!(w.hook && w.email_line && w.where), w.thin_reason || "no hook from their own words", "hold");

  // 2. Name, company and batch match the sources.
  const id: string[] = [];
  if (!identity.ycNames.some((n) => n.toLowerCase() === identity.name.toLowerCase())) id.push(`${identity.name} isn't a founder on the YC page`);
  if (identity.company.toLowerCase() !== identity.ycCompany.toLowerCase()) id.push(`company ${identity.company} vs YC ${identity.ycCompany}`);
  if (identity.batch !== identity.ycBatch) id.push(`batch ${identity.batch} vs YC ${identity.ycBatch}`);
  push("identity_matches_sources", id.length === 0, id.join("; "), "hold");

  // 3. Banned words, dashes, the YC congrats opener, after-Demo-Day wording.
  const texts: [string, string][] = [
    ["known_for", w.known_for], ["email line", w.email_line ?? ""],
    ...w.topics.map((t, i) => [`topic ${i + 1}`, t.topic] as [string, string]),
    ...w.audiences.map((a, i) => [`audience ${i + 1}`, `${a.who} ${a.needs}`] as [string, string]),
    ...w.video_ideas.map((v, i) => [`video idea ${i + 1}`, `${v.hook}\n${v.covers}`] as [string, string]),
    ...w.posts.map((p, i) => [`post ${i + 1}`, p.text] as [string, string]),
    ["x dm topic", w.x_dm_topic ?? ""],
  ];
  const msgTexts: [string, string][] = [
    ["email 1", messages.email_1.body ?? ""], ["linkedin message", messages.li_message.text ?? ""],
    ["email 2", messages.email_2.body], ["x dm", messages.x_dm.text ?? ""], ["email 3", messages.email_3.body],
    ["linkedin note", messages.li_request.note],
  ];
  const style: string[] = [];
  for (const [where, t] of [...texts, ...msgTexts]) {
    if (/[–—]/.test(t)) style.push(`${where}: em or en dash`);
    if (/;/.test(t)) style.push(`${where}: semicolon`);
    for (const b of AI_WORDS) if (has(t, b)) style.push(`${where}: "${b}"`);
    for (const b of OFFER_BANS) if (has(t, b)) style.push(`${where}: banned offer wording "${b}"`);
    if (/!/.test(t)) style.push(`${where}: exclamation mark`);
    if (/(^|\n)\s*#\w/.test(t)) style.push(`${where}: hashtag`);
  }
  if (/congrat\w*[^.\n]{0,40}\b(yc|y combinator|getting in)/i.test(messages.email_1.body ?? "")) style.push(`email 1: opens with congrats on YC`);
  if (group === "after_demo_day") {
    for (const [where, t] of [...texts, ...msgTexts]) for (const re of AFTER_DEMO_DAY_BANS) if (re.test(t)) style.push(`${where}: after-Demo-Day ban "${t.match(re)![0]}"`);
  }
  push("no_banned_words_or_dashes", style.length === 0, style.join("; "), "rewrite");

  // 4. Lengths: email 1 under 160 words, LinkedIn note under 200 chars, DMs under 280 chars.
  const len: string[] = [];
  if (messages.email_1.body && words(messages.email_1.body) >= 160) len.push(`email 1 is ${words(messages.email_1.body)} words`);
  if (messages.li_request.note.length >= 200) len.push(`LinkedIn note is ${messages.li_request.note.length} chars`);
  if ((messages.x_dm.text ?? "").length >= 280) len.push(`X DM is ${messages.x_dm.text!.length} chars`);
  if ((messages.li_message.text ?? "").length >= 280) len.push(`LinkedIn message is ${messages.li_message.text!.length} chars`);
  push("message_lengths", len.length === 0, len.join("; "), "rewrite");

  // 5. Email verified valid: else email touches are skipped, LinkedIn and X continue.
  push("email_verified_valid", args.emailStatus === "valid", `email status is ${args.emailStatus}`, "skip_email");

  // 6. Plan page check: no /plan route until build step 6.
  out.push({ check: "plan_page_200_noindex", pass: true, detail: "not run: the plan page route is build step 6", onFail: "none" });
  return out;
}
