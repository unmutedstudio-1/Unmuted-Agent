// Spec section 6: research, write and self-check one founder. Writes everything to the
// founders table. Sends nothing, schedules nothing, builds no plan page route (step 6).
// Gathering adapted from the old app's agent/research.py (YC data, launch post first,
// search filtered to results actually about them, every fact kept only if its source was read).

import { chatJson } from "../lib/llm";
import { codeChecks, skipReason, emailBlocked, EMAIL_SENDABLE, type CheckResult, type Written } from "../lib/checks";
import { emailDates, nextBatchStart, pilotMonday, pilotTimeline, todayIst, workingDay } from "../lib/dates";
import { buildMessages, type Group } from "../lib/messages";
import { normLinkedin, normXHandle } from "../lib/normalize";
import { Spend, SpendCapReached } from "../lib/spend";
import { getSettings, selectRows, updateRows, storePhoto } from "../lib/supabase";
import { exaSearch, findEmail, normUrl, readPages, xProfile, ycCompany, type Page, type XProfile, type YcFounder } from "../lib/tools";
import { JUDGE_PROMPT } from "../prompts/judge";
import { RESEARCH_PROMPT } from "../prompts/research";
import { POST_RULES, REPAIR_PROMPT, X_TOPIC_PROMPT, writePrompt, type PostMode } from "../prompts/write";
import { chat } from "../lib/llm";

type FounderRow = { x_handle: string | null; id: string; slug: string; company: string; yc_company_slug: string; website: string | null; research: any; cost_usd: number | string | null; email: string | null; email_status: string | null; x_user_id: string | null; batch_id: string | null };

export type FounderResult = { founderId: string; status: string; reason: string | null; costUsd: number; written?: Written; checks?: any };

export type RunOptions = {
  writeOnly?: boolean;   // reuse the saved research: writing and self-check cost only
  postMode?: PostMode;   // force a post mode (comparison runs); default: thin when under 3 quotes
  effort?: string;       // reasoning effort for the writing model (default "low")
  noFixes?: boolean;     // one draft and one self-check, no rewrite or repair (comparison runs)
  dryRun?: boolean;      // don't save the writing to the founder (cost is still recorded)
  researchOnly?: boolean; // stop after research is saved (to check how much of their own words we found)
  maxRounds?: number;    // repair rounds after the draft (default 3)
};

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9$%]+/g, " ").trim();

type Repair = {
  edits?: { old: string; new: string }[];
  posts?: { index: number; text: string; ids: string[]; quote_id?: string; quote?: string }[];
  video_ideas?: { index: number; hook: string; covers: string; ids: string[] }[];
  topics?: { index: number; topic: string; from_id: string; their_line: string }[];
  email_line?: string | null; where?: string | null; known_for?: string | null; drop_email_quote?: boolean;
  x_dm_topic?: string | null;
};

/** Which pieces the failed checks name. A repair may only replace those; anything else is kept. */
export function scopeOf(details: string[]): { posts: Set<number>; videos: Set<number>; topics: Set<number>; knownFor: boolean; emailLine: boolean; xDm: boolean; any: boolean } {
  const posts = new Set<number>(), videos = new Set<number>(), topics = new Set<number>();
  const grab = (text: string, word: string, into: Set<number>) => {
    const re = new RegExp(`\\b${word}\\s*(\\[\\d\\]|\\d)((?:\\s*(?:,|and|&)\\s*\\d)*)`, "gi");
    for (const m of text.matchAll(re)) {
      const bracket = m[1].startsWith("[");
      for (const d of (m[1] + m[2]).match(/\d/g) ?? []) into.add(Number(d) + (bracket ? 1 : 0));
    }
  };
  const all = details.join(" \n ");
  grab(all, "posts?", posts); grab(all, "video[ _]?ideas?", videos); grab(all, "topics?", topics);
  return {
    posts, videos, topics,
    knownFor: /known[ _]for/i.test(all), emailLine: /email[ _]?(line|1)|linkedin[ _]message|email_line/i.test(all), xDm: /x[ _]dm/i.test(all),
    any: !posts.size && !videos.size && !topics.size && !/known[ _]for|email|linkedin[ _]message|x[ _]dm/i.test(all),
  };
}

/** Apply one repair round. Only what the repair names changes; everything else stays as it was. */
function applyRepair(w: Written, r: Repair, scope: ReturnType<typeof scopeOf>): { w: Written; changed: string[]; missed: string[]; refused: string[] } {
  const refused: string[] = [];
  const out: Written = JSON.parse(JSON.stringify(w));
  const changed: string[] = [];
  const missed: string[] = [];
  const tidy = (t: string) => t.replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").replace(/\n +/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const ok = (set: Set<number>, i: number, what: string) => (scope.any || set.has(i) ? true : (refused.push(`${what} ${i}`), false));
  for (const p of r.posts ?? []) if (out.posts[p.index - 1] && p.text && ok(scope.posts, p.index, "post")) { out.posts[p.index - 1] = { text: p.text.trim(), ids: p.ids ?? out.posts[p.index - 1].ids, quote_id: p.quote_id ?? out.posts[p.index - 1].quote_id, quote: p.quote ?? out.posts[p.index - 1].quote }; changed.push(`post ${p.index}`); }
  for (const v of r.video_ideas ?? []) if (out.video_ideas[v.index - 1] && v.hook && ok(scope.videos, v.index, "video idea")) { out.video_ideas[v.index - 1] = { hook: v.hook, covers: v.covers, ids: v.ids ?? [] }; changed.push(`video idea ${v.index}`); }
  for (const t of r.topics ?? []) if (out.topics[t.index - 1] && t.topic && ok(scope.topics, t.index, "topic")) { out.topics[t.index - 1] = { topic: t.topic, from_id: t.from_id, their_line: t.their_line }; changed.push(`topic ${t.index}`); }
  if (r.email_line) { if (scope.any || scope.emailLine) { out.email_line = r.email_line; changed.push("email line"); } else refused.push("email line"); }
  if (r.where) { out.where = r.where; changed.push("where"); }
  if (r.known_for) { if (scope.any || scope.knownFor) { out.known_for = r.known_for; changed.push("known for"); } else refused.push("known for"); }
  if (r.drop_email_quote) { out.email_quote = null; out.email_quote_id = null; changed.push("email quote dropped"); }
  for (const e of r.edits ?? []) {
    const old = (e.old ?? "").trim();
    if (!old) continue;
    let done = false;
    const fix = (t: string) => { if (done || !t?.includes(old)) return t; done = true; return tidy(t.replace(old, e.new ?? "")); };
    out.posts = out.posts.map((p) => ({ ...p, text: fix(p.text) }));
    out.video_ideas = out.video_ideas.map((v) => ({ ...v, hook: fix(v.hook), covers: fix(v.covers) }));
    out.topics = out.topics.map((t) => ({ ...t, topic: fix(t.topic) }));
    out.known_for = fix(out.known_for);
    if (out.email_line) out.email_line = fix(out.email_line);
    if (done) changed.push(`edit: "${old.slice(0, 60)}"`); else missed.push(old);
  }
  return { w: out, changed, missed, refused };
}

const GROUP_BY_BATCH: Record<string, "w27" | "f26" | "news"> = { "Winter 2027": "w27", "Fall 2026": "f26", "Summer 2026": "news", "Spring 2026": "news" };
const SHORT_BATCH: Record<string, string> = { "Winter 2027": "W27", "Fall 2026": "F26", "Summer 2026": "S26", "Spring 2026": "X26" };

function guessTimezone(location: string): string | null {
  const l = location.toLowerCase();
  const map: [RegExp, string][] = [
    [/san francisco|bay area|palo alto|mountain view|oakland|berkeley|san jose|los angeles|seattle|portland|california|\bca\b/, "America/Los_Angeles"],
    [/new york|brooklyn|boston|miami|atlanta|washington|toronto|philadelphia|\bny\b|\bma\b/, "America/New_York"],
    [/chicago|austin|dallas|houston|texas|denver/, "America/Chicago"],
    [/london|united kingdom|\buk\b/, "Europe/London"], [/berlin|paris|amsterdam|munich|zurich|stockholm|madrid/, "Europe/Berlin"],
    [/bangalore|bengaluru|mumbai|delhi|india/, "Asia/Kolkata"], [/singapore/, "Asia/Singapore"], [/sydney|melbourne|australia/, "Australia/Sydney"],
    [/tokyo|japan/, "Asia/Tokyo"],
  ];
  return map.find(([re]) => re.test(l))?.[1] ?? null;
}

function pickLead(founders: YcFounder[]): YcFounder | null {
  // The face of the company, usually the CEO (spec section 3).
  return founders.find((f) => /\bceo\b|chief executive/i.test(f.title)) ?? founders[0] ?? null;
}

function xHandleOf(url: string | null): string | null {
  return normXHandle(url);
}

function aboutThem(p: Page, name: string, company: string, domain: string | null): boolean {
  const t = `${p.title} ${p.text} ${p.author ?? ""} ${p.url}`.toLowerCase();
  return t.includes(name.toLowerCase()) || t.includes(company.toLowerCase()) || (!!domain && t.includes(domain));
}

function linkedinPoster(url: string): string | null {
  const m = url.match(/linkedin\.com\/posts\/([^_/?#]+)/i);
  return m ? m[1].toLowerCase() : null;
}

export async function runFounder(founderId: string, runId: string, opts: RunOptions = {}): Promise<FounderResult> {
  const [row] = (await selectRows("founders", `select=*&id=eq.${founderId}`)) as unknown as FounderRow[];
  if (!row) throw new Error(`Founder ${founderId} not found`);
  const settings = await getSettings();
  const spend = new Spend(runId, founderId, Number(settings.spend_cap_per_founder_usd ?? 0.6), {
    exaSearches: Number(settings.exa_max_searches_per_founder ?? 3),
    exaPages: Number(settings.exa_max_pages_per_founder ?? 4),
    firecrawlPages: Number(settings.firecrawl_max_pages_per_founder ?? 2),
  });

  const prior = Number(row.cost_usd ?? 0);
  const save = async (patch: Record<string, unknown>) => updateRows("founders", `id=eq.${founderId}`, patch);
  const finish = async (status: string, reason: string | null, patch: Record<string, unknown> = {}): Promise<FounderResult> => {
    // cost_usd is this founder's total across every run (reruns add, never overwrite).
    await save({ ...patch, status, status_reason: reason, cost_usd: +(prior + spend.total).toFixed(5), researched_at: new Date().toISOString() });
    return { founderId, status, reason, costUsd: +spend.total.toFixed(5) };
  };

  // ---------- 1. Free: YC data and the section 3 skip checks ----------
  const yc = await ycCompany(row.yc_company_slug);
  const lead = pickLead(yc.founders);
  if (!lead) return finish("held", "skip: YC lists no founders");
  const [firstName, ...rest] = lead.name.split(/\s+/);
  const domain = (() => { try { return new URL(yc.website || row.website || "").hostname.replace(/^www\./, "") || null; } catch { return null; } })();
  const groupKey = GROUP_BY_BATCH[yc.batch] ?? "news";
  const group: Group = groupKey === "w27" ? "w27" : "after_demo_day";
  await save({
    first_name: firstName, last_name: rest.join(" ") || null, role: lead.title, company: yc.name,
    company_one_liner: yc.one_liner, yc_batch: SHORT_BATCH[yc.batch] ?? yc.batch, founder_group: groupKey,
    timezone: guessTimezone(yc.location), linkedin_url: lead.linkedin_url, x_handle: xHandleOf(lead.x_url),
    photo_url: (await storePhoto(founderId, lead.photo)) ?? null, headline: lead.bio ? lead.bio.slice(0, 200) : yc.one_liner,
    website: yc.website || row.website, company_domain: domain,
  });

  const skip = await skipReason({
    founderId, company: yc.name, domain, linkedinUrl: lead.linkedin_url, xUrl: lead.x_url,
    industry: row.research?.pick?.industry ?? null, bio: lead.bio,
  });
  if (skip) return finish(skip.status, skip.reason);

  const name = lead.name;
  let research: any;
  let email = { email: null as string | null, status: "none" as string, source: "" };
  let hasX = false;
  try {
   if (opts.writeOnly) {
    // Reuse the saved research: no Exa, Firecrawl, X or email calls.
    if (!row.research?.facts) throw new Error("No saved research for this founder: run it in full first.");
    research = row.research;
    email = { email: row.email, status: row.email_status ?? "none", source: "" };
    hasX = !!row.x_user_id;
    // Older saved research may hold only their X replies: fetch their own posts once (cached).
    const isX = (u: string) => /(^|\/\/)(www\.)?(x|twitter)\.com\//.test(u ?? "");
    const own = (research.already_posted ?? []).filter((p: any) => isX(p.url) && !/^@/.test(String(p.text ?? "").trim()));
    if (hasX && row.x_handle && !own.length) {
      const fresh = await xProfile(spend, row.x_handle).catch(() => null);
      if (fresh?.posts.length) {
        research = { ...research, already_posted: [...(research.already_posted ?? []).filter((p: any) => !isX(p.url)), ...fresh.posts.map((p) => ({ url: p.url, date: p.date, text: p.text }))] };
        await save({ research, x_last_post_url: fresh.posts[0].url, x_last_post_date: fresh.last_active ?? fresh.posts[0].date });
      }
    }
   } else {
    // ---------- 2. Paid research (cached, capped) ----------
    const thin = Number(settings.exa_thin_chars ?? 800);
    const notes: string[] = [];

    let x: XProfile | null = null;
    const handle = xHandleOf(lead.x_url);
    if (handle) {
      try { x = await xProfile(spend, handle); } catch (e) { notes.push(`X lookup failed: ${(e as Error).message}`); }
    }

    // Their own words first: launch post, then the company site last (spec 6 step 2).
    const read = await readPages(spend, [...yc.launch_urls.slice(0, 2), yc.website].filter(Boolean), thin);
    notes.push(...read.notes);

    const searches: { kind: string; q: string; opts: Parameters<typeof exaSearch>[2] }[] = [
      { kind: "linkedin", q: `${name} ${yc.name}`, opts: { num: 6, includeDomains: ["linkedin.com"], maxChars: 1500 } },
      { kind: "interviews", q: `${name} ${yc.name} founder interview, podcast, talk or blog post`, opts: { num: 5, maxChars: 2000 } },
      { kind: "hacker_news", q: `${name} ${yc.name}`, opts: { num: 3, includeDomains: ["news.ycombinator.com"], maxChars: 1200 } },
    ];
    const results: (Page & { kind: string })[] = [];
    for (const s of searches) {
      try {
        for (const p of await exaSearch(spend, s.q, s.opts)) if (aboutThem(p, name, yc.name, domain)) results.push({ ...p, kind: s.kind });
      } catch (e) { notes.push(`${s.kind} search failed: ${(e as Error).message}`); }
    }

    // LinkedIn: their own posts only (the poster in the URL is them).
    const liHandle = normLinkedin(lead.linkedin_url)?.split("/").pop() ?? null;
    const nameSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const liPosts = results
      .filter((r) => r.kind === "linkedin" && linkedinPoster(r.url))
      .filter((r) => { const p = linkedinPoster(r.url)!; return p === liHandle || p === nameSlug || p.startsWith(`${nameSlug}-`); })
      .sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""));

    // Email: find and verify. treg's verdict decides: valid or no verdict -> email; catch-all and risky -> skip.
    try { email = await findEmail(spend, { fullName: name, domain, linkedinUrl: lead.linkedin_url }); }
    catch (e) { notes.push(`Email lookup failed: ${(e as Error).message}`); }
    if (email.email) {
      const again = await skipReason({ founderId, company: yc.name, domain, linkedinUrl: null, xUrl: null, email: email.email, industry: null, bio: "x".repeat(50) });
      if (again?.status === "do_not_contact") return finish("do_not_contact", `${again.reason} (matched on email)`);
      // A bounced address blocks email only: the founder carries on with LinkedIn and X.
      const blocked = await emailBlocked(email.email);
      if (blocked) { notes.push(`Email not used: ${blocked}`); email = { ...email, status: "invalid" }; }
    }

    // ---------- 3. Research model (cheap): facts with sources ----------
    const sources = new Map<string, string>(); // normalised url -> label
    sources.set(normUrl(yc.url), "YC company profile");
    for (const p of read.pages) sources.set(normUrl(p.url), p.url.includes("/launches/") ? "YC launch post" : "Company website");
    for (const r of results) sources.set(normUrl(r.url), r.kind);
    for (const p of x?.posts ?? []) sources.set(normUrl(p.url), "X post");

    const input = [
      `=== FOUNDER TO RESEARCH ===\n${JSON.stringify({ name, title: lead.title, bio: lead.bio, x: lead.x_url, linkedin: lead.linkedin_url, yc_url: yc.url }, null, 1)}`,
      `=== COMPANY (YC listing: ${yc.url}) ===\n${JSON.stringify({ name: yc.name, batch: yc.batch, one_liner: yc.one_liner, description: yc.long_description, website: yc.website, location: yc.location, tags: yc.tags })}`,
      ...read.pages.filter((p) => p.url.includes("/launches/")).map((p) => `=== YC LAUNCH POST ===\nURL: ${p.url}\n\n${p.text}`),
      ...(x?.posts ?? []).map((p) => `=== X POST (by ${name}) ===\nURL: ${p.url}\nDATE: ${p.date}\n\n${p.text}`),
      ...(x?.description ? [`=== X BIO ===\nURL: https://x.com/${x.handle}\n\n${x.description}`] : []),
      ...liPosts.map((p) => `=== LINKEDIN POST (by ${name}) ===\nURL: ${p.url}\nDATE: ${p.published}\n\n${p.text}`),
      ...results.filter((r) => r.kind !== "linkedin").map((r) => `=== ${r.kind.toUpperCase()} ===\nURL: ${r.url}\nTITLE: ${r.title}\nAUTHOR: ${r.author}\nDATE: ${r.published}\n\n${r.text}`),
      ...read.pages.filter((p) => !p.url.includes("/launches/")).map((p) => `=== COMPANY WEBSITE (use last) ===\nURL: ${p.url}\n\n${p.text}`),
      "Return only the JSON.",
    ].join("\n\n");
    if (x?.description) sources.set(normUrl(`https://x.com/${x.handle}`), "X bio");

    const researchModel = String(settings.model_research);
    const raw = await chatJson<any>(spend, researchModel, RESEARCH_PROMPT, input, { maxTokens: 8000, label: "research" });

    // Keep only what came from a source we actually read.
    const known = (u?: string) => !!u && sources.has(normUrl(u));
    const dropped: string[] = [];
    const facts = (raw.facts ?? []).filter((f: any) => f?.text && (known(f.source_url) || (dropped.push(`fact: ${f.text}`), false)))
      .map((f: any, i: number) => ({ id: `f${i + 1}`, old: f.id, about: f.about === "founder" ? "founder" : "company", text: f.text, source_url: f.source_url }));
    const quotes = (raw.voice_samples ?? []).filter((q: any) => q?.text && (known(q.source_url) || (dropped.push(`quote: ${q.text}`), false)))
      .map((q: any, i: number) => ({ id: `q${i + 1}`, old: q.id, text: q.text, source_url: q.source_url, where: q.where, date: q.date ?? null }));
    const idMap = new Map<string, string>([...facts, ...quotes].map((x: any) => [x.old, x.id]));
    research = {
      founder: raw.founder, company: raw.company, funding_announced: !!raw.funding_announced,
      facts: facts.map(({ old, ...f }: any) => f),
      voice_samples: quotes.map(({ old, ...q }: any) => q),
      opinions: (raw.opinions ?? []).filter((o: any) => known(o?.source_url)),
      hook_candidates: (raw.hook_candidates ?? []).filter((h: any) => known(h?.source_url))
        .map((h: any) => ({ ...h, proof_ids: (h.proof_ids ?? []).map((i: string) => idMap.get(i)).filter(Boolean) })),
      thin_sources: !!raw.thin_sources, thin_note: raw.thin_note ?? "",
      already_posted: [...(x?.posts ?? []).map((p) => ({ url: p.url, date: p.date, text: p.text })), ...liPosts.map((p) => ({ url: p.url, date: p.published, text: p.text.slice(0, 1200) }))],
      meta: {
        sources_read: [...sources.entries()].map(([url, label]) => ({ url, label })),
        notes: [...notes, ...spend.notes], dropped, model: researchModel,
      },
    };
    hasX = !!x;
    await save({
      facts: research.facts, research, email: email.email, email_status: email.status, email_source: email.source || null,
      x_user_id: x?.id ?? null, x_last_post_url: x?.posts[0]?.url ?? null, x_last_post_date: x?.last_active ?? (x?.posts[0]?.date || null),
      linkedin_last_post_url: liPosts[0]?.url ?? null, linkedin_last_post_date: liPosts[0]?.published ?? null,
      photo_url: (await storePhoto(founderId, x?.photo?.replace("_normal", "_400x400"))) ?? (await storePhoto(founderId, lead.photo)),
    });
   }
    if (opts.researchOnly) {
      await save({ cost_usd: +(prior + spend.total).toFixed(5), researched_at: new Date().toISOString() });
      return { founderId, status: "research_only", reason: `${research.voice_samples.length} quotes of their own, ${research.facts.length} facts`, costUsd: +spend.total.toFixed(5) };
    }
    const ids = new Set<string>([...research.facts.map((f: any) => f.id), ...research.voice_samples.map((q: any) => q.id)]);
    const companyFactIds = new Set<string>(research.facts.filter((f: any) => f.about !== "founder").map((f: any) => f.id));
    const theirIds = new Set<string>([...research.voice_samples.map((q: any) => q.id), ...research.facts.filter((f: any) => f.about === "founder").map((f: any) => f.id)]);
    const mode: PostMode = opts.postMode ?? (research.voice_samples.length < 3 ? "thin" : "full");

    // ---------- 4. Dates and messages ----------
    const window = settings.no_cold_email_window as { start: string; end: string; resume: string };
    // A founder picked into a batch (4.3) starts on that batch's day; otherwise the next batch day.
    const batchDay = row.batch_id
      ? String(((await selectRows("batches", `select=start_date&id=eq.${row.batch_id}`))[0] as any)?.start_date ?? "")
      : "";
    const start = batchDay && batchDay > todayIst() ? batchDay : nextBatchStart(todayIst(), window);
    const [e1, e2, e3] = emailDates(start);
    const pilots = await selectRows("pilots", "select=start_monday&refunded=eq.false");
    const booked: Record<string, number> = {};
    for (const p of pilots) booked[String(p.start_monday)] = (booked[String(p.start_monday)] ?? 0) + 1;
    const monday = pilotMonday(e3, booked, Number(settings.max_new_pilots_per_week ?? 2));
    const dates = { li_request: start, email_1: e1, li_message: workingDay(start, 3), email_2: e2, x_dm: workingDay(start, 6), email_3: e3 };

    const writeModel = String(settings.model_write);
    const judgeModel = String(settings.model_judge);
    const writerInput = (extra = "") => [
      `WRITING FOR: ${name}, ${lead.title} at ${yc.name} (YC ${yc.batch}). Group: ${group}. Today: ${todayIst()}.`,
      `RESEARCH:\n${JSON.stringify({ founder: research.founder, company: research.company, funding_announced: research.funding_announced, facts: research.facts, voice_samples: research.voice_samples, opinions: research.opinions, hook_candidates: research.hook_candidates, thin_note: research.thin_note })}`,
      `ALREADY POSTED (never hand these back):\n${JSON.stringify(research.already_posted)}`,
      extra, "Return only the JSON.",
    ].filter(Boolean).join("\n\n");

    const quoteOk = (w: Written) => {
      // The email 1 quote must be their exact words (ignoring punctuation and case), 3 to 12 words.
      const q = (w.email_quote ?? "").trim().replace(/^["']|["'.,]$/g, "");
      if (!q || !w.email_quote_id) return null;
      const src = research.voice_samples.find((v: any) => v.id === w.email_quote_id);
      const n = (q.match(/\S+/g) ?? []).length;
      return src && n >= 3 && n <= 12 && norm(src.text).includes(norm(q)) ? q : null;
    };

    // X DM topic: the old app's way, a cheap model names the topic of their latest real X post.
    let xTopic: { topic: string; url: string } | null = null;
    const xPosts = (research.already_posted ?? []).filter((p: any) => /(^|\/\/)(www\.)?(x|twitter)\.com\//.test(p.url ?? ""));
    if (hasX) {
      // Their own X posts from the last 60 days, newest first; the model picks the newest about their work.
      const since = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
      const latest = (research.already_posted ?? [])
        .filter((p: any) => /(^|\/\/)(www\.)?(x|twitter)\.com\//.test(p.url ?? "") && !/^(@|rt @)/i.test((p.text ?? "").trim()) && String(p.date ?? "") >= since)
        .sort((x: any, y: any) => String(y.date ?? "").localeCompare(String(x.date ?? ""))).slice(0, 10);
      if (latest.length) {
        const pick = await chatJson<{ index: number | null; topic: string | null }>(spend, String(settings.model_research), X_TOPIC_PROMPT,
          latest.map((p: any, i: number) => `${i + 1}. (${p.date}) ${String(p.text).slice(0, 600)}`).join("\n\n"), { maxTokens: 600, label: "x topic", effort: "minimal" });
        const chosen = pick.index ? latest[pick.index - 1] : null;
        const t = (pick.topic ?? "").trim().toLowerCase().replace(/["'.]/g, "").replace(/[–—]/g, " ");
        if (chosen && t && t.split(/\s+/).length <= 8) xTopic = { topic: t, url: chosen.url };
      }
    }

    const messagesOf = (w: Written) => buildMessages({
      group, firstName, company: yc.name, slug: row.slug, emailLine: w.email_line, where: w.where, emailQuote: quoteOk(w),
      xDmTopic: xTopic?.topic ?? null, pilotPriceUsd: Number(settings.pilot_price_usd ?? 1000), pilotMonday: monday, dates,
      hasX, emailValid: EMAIL_SENDABLE.includes(email.status),
    });
    const codeOf = (w: Written, messages: ReturnType<typeof messagesOf>) => codeChecks({
      w, ids, group, messages, emailStatus: email.status, postRule: POST_RULES[mode], companyFactIds, theirIds,
      alreadyPosted: (research.already_posted ?? []).map((p: any) => String(p.text ?? "")),
      quotes: new Map(research.voice_samples.map((q: any) => [q.id, String(q.text)])),
      identity: { name, company: yc.name, batch: yc.batch, ycNames: yc.founders.map((f) => f.name), ycCompany: yc.name, ycBatch: yc.batch },
    });

    const judgeOnce = async (w: Written, messages: ReturnType<typeof messagesOf>) => chatJson<any>(spend, judgeModel, JUDGE_PROMPT,
      `RESEARCH:\n${JSON.stringify({ facts: research.facts, voice_samples: research.voice_samples, opinions: research.opinions, already_posted: research.already_posted })}\n\nWRITTEN:\n${JSON.stringify({
        hook: w.hook, known_for: w.known_for, topics: w.topics, video_ideas: w.video_ideas, posts: w.posts,
        // Every per-founder line in the messages is checked too, not just email 1.
        // Only the per-founder line of each message: the rest is fixed spec copy, not checked here.
        messages: {
          email_1_line: ((messages.email_1.body ?? "").split("\n\n")[1] ?? "").split(/(?<=\.)\s/)[0] || null,
          linkedin_message_line: (messages.li_message.text ?? "").split("\n\n")[1]?.split(" is the kind of thing")[0] || null,
          x_dm_line: xTopic ? `liked your post on ${xTopic.topic}` : null,
          x_dm_refers_to_post: xTopic ? (research.already_posted ?? []).find((p: any) => p.url === xTopic!.url)?.text ?? null : null,
        },
      })}\n\nReturn only the JSON.`,
      { maxTokens: 3000, label: "judge" });

    const judgeChecksOf = (judge: any): CheckResult[] => {
      const pass = Number(settings.judge_pass_score ?? 4);
      return [
        { check: "hook_specific", pass: !!judge.hook_specific?.pass, detail: judge.hook_specific?.why ?? "", onFail: "rewrite" },
        { check: "not_website_or_generic", pass: Number(judge.not_generic?.score) >= pass, detail: `score ${judge.not_generic?.score}: ${judge.not_generic?.why ?? ""} ${judge.not_generic?.weakest ?? ""}`.trim(), onFail: "rewrite" },
        { check: "would_post_today", pass: Number(judge.would_post?.score) >= pass, detail: `score ${judge.would_post?.score}: ${judge.would_post?.why ?? ""} ${judge.would_post?.weakest ?? ""}`.trim(), onFail: "rewrite" },
        // Hard fail: wrong or unsupported facts only. Voice liberties are recorded, never failed.
        { check: "claims_supported", pass: !(judge.wrong_facts ?? []).length, detail: (judge.wrong_facts ?? []).map((u: any) => `${u.where}: "${u.claim}" (${u.problem})`).join("; "), onFail: "rewrite" },
      ];
    };
    const JUDGE_CHECKS = ["hook_specific", "not_website_or_generic", "would_post_today", "claims_supported"];
    const blocking = (c: CheckResult) => !c.pass && c.onFail !== "skip_email" && c.onFail !== "none";

    /** Code checks always (free). The judge runs only once the code checks pass ("before the judges"),
     *  and after that re-runs only the judge checks that failed; passed ones carry over. */
    let judgeState: CheckResult[] | null = null;
    let lastJudge: any = null;
    const evaluate = async (w: Written) => {
      const messages = messagesOf(w);
      const code = codeOf(w, messages);
      const codeFailing = code.filter(blocking);
      let judgeChecks: CheckResult[] = judgeState ?? [];
      if (!codeFailing.length && w.hook) {
        const toRun = judgeState ? judgeState.filter((c) => !c.pass).map((c) => c.check) : JUDGE_CHECKS;
        if (toRun.length) {
          lastJudge = await judgeOnce(w, messages);
          const fresh = judgeChecksOf(lastJudge);
          judgeChecks = fresh.map((c) => toRun.includes(c.check) ? c : judgeState!.find((k) => k.check === c.check)!);
          judgeState = judgeChecks;
        }
      }
      const all = [...code, ...judgeChecks];
      const judged = !!judgeState;
      return { messages, checks: all, judge: lastJudge, judged, failing: all.filter(blocking) };
    };

    // ---------- 5. Write (strong model), then up to 3 repair rounds ----------
    const rule = POST_RULES[mode];
    let written = await chatJson<Written>(spend, writeModel, writePrompt(group, mode), writerInput(), { maxTokens: 14000, label: "write", effort: opts.effort });
    let result = await evaluate(written);
    const attempts: any[] = [{ step: "draft", checks: result.checks }];
    const maxRounds = opts.noFixes ? 0 : (opts.maxRounds ?? 3);

    for (let round = 1; round <= maxRounds; round++) {
      const done = result.failing.length === 0 && result.judged;
      if (done || !written.hook || result.failing.some((c) => c.onFail === "hold")) break;
      const HINTS: Record<string, string> = {
        message_lengths: " (the LinkedIn message and email 1 are built from email_line: shorten email_line, 4 to 10 words)",
        claims_supported: " (fix only the wrong facts; never change the words inside a quote. Lines under messages come from email_line, or x_dm_topic for the X DM)",
      };
      const problems = result.failing.map((c) => `- ${c.check}: ${c.detail}${HINTS[c.check] ?? ""}`).join("\n");
      const scope = scopeOf(result.failing.map((c) => `${c.check}: ${c.detail}`));
      if (result.failing.some((c) => c.check === "message_lengths")) scope.emailLine = true;
      const material = {
        known_for: written.known_for, email_line: written.email_line, where: written.where, email_quote: quoteOk(written), x_dm_topic: xTopic?.topic ?? null,
        topics: written.topics.map((t, i) => ({ index: i + 1, ...t })),
        video_ideas: written.video_ideas.map((v, i) => ({ index: i + 1, ...v })),
        posts: written.posts.map((p, i) => ({ index: i + 1, words: (p.text.match(/\S+/g) ?? []).length, ...p })),
      };
      const repair = await chatJson<Repair>(spend, writeModel, REPAIR_PROMPT,
        `LENGTH RULES: ${rule.count} posts, each ${rule.min} to ${rule.max} words${mode === "thin" ? ", short and casual in their own voice" : ""}.\n\nRESEARCH:\n${JSON.stringify({ facts: research.facts, voice_samples: research.voice_samples, opinions: research.opinions })}\n\nALREADY POSTED (never open a post with these words):\n${JSON.stringify((research.already_posted ?? []).map((p: any) => p.text))}\n\nTHEIR X POSTS (for x_dm_topic, 2 to 6 words saying only what one of these says):\n${JSON.stringify(xPosts.map((p: any) => ({ url: p.url, text: p.text })))}\n\nMATERIAL:\n${JSON.stringify(material)}\n\nPROBLEMS (fix only these):\n${problems}\n\nReturn only the JSON.`,
        { maxTokens: 6000, label: `repair ${round}`, effort: opts.effort });
      const fixed = applyRepair(written, repair, scope);
      written = fixed.w;
      if (repair.x_dm_topic && xTopic && (scope.xDm || scope.any)) { xTopic = { ...xTopic, topic: repair.x_dm_topic.toLowerCase().replace(/["'.]/g, "").trim() }; fixed.changed.push("x dm topic"); }
      result = await evaluate(written);
      attempts.push({ step: `repair ${round}`, changed: fixed.changed, missed: fixed.missed, refused: fixed.refused, checks: result.checks });
    }
    if (!result.judged && result.failing.length === 0) {
      // Code checks pass but the judge never ran (it can't be skipped): run it once.
      result = await evaluate(written);
    }

    const plan = {
      header: group === "w27" ? `${firstName}, what you'd be known for by Demo Day` : `${firstName}, what you'd be known for over the next 90 days`,
      known_for: written.known_for,
      timeline: pilotTimeline(monday),
      pilot_monday: monday,
      offer: { pilot_usd: Number(settings.pilot_price_usd ?? 1000), monthly_usd: Number(settings.monthly_price_usd ?? 4000), capacity: settings.new_founders_per_month },
    };
    const passed = result.failing.length === 0 && result.judged;
    const steps = attempts.map((a) => a.step).join(", then ");
    const reason = passed ? null : `failed after ${steps}: ${result.failing.map((c) => `${c.check} (${c.detail})`).join("; ") || "the judge never ran (no hook)"}`;

    if (opts.dryRun) {
      await save({ cost_usd: +(prior + spend.total).toFixed(5) });
      return { founderId, status: passed ? "queued" : "held", reason, costUsd: +spend.total.toFixed(5), written, checks: { attempts, judge: result.judge, mode, messages: result.messages } };
    }
    return finish(passed ? "queued" : "held", reason, {
      hook: written.hook?.text ?? null, hook_source_url: written.hook?.source_url ?? null,
      assets: { post_mode: mode, email_quote: quoteOk(written), topics: (() => { const used = new Set<string>(); return written.topics.map((t) => { const quote = /^q\d+$/.test(t.from_id ?? "") && research.voice_samples.some((q: any) => q.id === t.from_id) && !used.has(t.from_id); if (quote) used.add(t.from_id); return { topic: t.topic, from_id: t.from_id, their_line: quote ? t.their_line : null }; }); })(), audience: written.audiences, video_ideas: written.video_ideas, posts: written.posts, email_line: written.email_line, where: written.where, x_dm_topic: xTopic?.topic ?? null, x_dm_source: xTopic?.url ?? null, plan },
      messages: result.messages,
      checks: { passed, attempts, judge: result.judge, cost: { total: +spend.total.toFixed(5), by_kind: spend.byKind(), used: spend.used } },
    });
  } catch (e) {
    if (e instanceof SpendCapReached) return finish("held", `spend cap: ${e.message}`);
    // Any other failure: keep the cost on the founder, mark it held with the error, then fail the run.
    await finish("held", `pipeline error: ${(e as Error).message}`);
    throw e;
  }
}
