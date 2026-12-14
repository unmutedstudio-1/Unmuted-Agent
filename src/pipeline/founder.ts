// Spec section 6: research, write and self-check one founder. Writes everything to the
// founders table. Sends nothing, schedules nothing, builds no plan page route (step 6).
// Gathering adapted from the old app's agent/research.py (YC data, launch post first,
// search filtered to results actually about them, every fact kept only if its source was read).

import { chatJson } from "../lib/llm";
import { codeChecks, skipReason, type CheckResult, type Written } from "../lib/checks";
import { emailDates, nextBatchStart, pilotMonday, pilotTimeline, todayIst, workingDay } from "../lib/dates";
import { buildMessages, type Group } from "../lib/messages";
import { normLinkedin, normXHandle } from "../lib/normalize";
import { Spend, SpendCapReached } from "../lib/spend";
import { getSettings, selectRows, updateRows } from "../lib/supabase";
import { exaSearch, findEmail, normUrl, readPages, xProfile, ycCompany, type Page, type XProfile, type YcFounder } from "../lib/tools";
import { JUDGE_PROMPT } from "../prompts/judge";
import { RESEARCH_PROMPT } from "../prompts/research";
import { POST_RULES, REPAIR_PROMPT, writePrompt, type PostMode } from "../prompts/write";

type FounderRow = { id: string; slug: string; company: string; yc_company_slug: string; website: string | null; research: any; cost_usd: number | string | null; email: string | null; email_status: string | null; x_user_id: string | null };

export type FounderResult = { founderId: string; status: string; reason: string | null; costUsd: number; written?: Written; checks?: any };

export type RunOptions = {
  writeOnly?: boolean;   // reuse the saved research: writing and self-check cost only
  postMode?: PostMode;   // force a post mode (comparison runs); default: thin when under 3 quotes
  effort?: string;       // reasoning effort for the writing model (default "low")
  noFixes?: boolean;     // one draft and one self-check, no rewrite or repair (comparison runs)
  dryRun?: boolean;      // don't save the writing to the founder (cost is still recorded)
};

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9$%]+/g, " ").trim();

/** Apply the repair edits to every text field. Only the flagged sentences change. */
function applyEdits(w: Written, edits: { old: string; new: string }[]): { w: Written; applied: number; missed: string[] } {
  const out: Written = JSON.parse(JSON.stringify(w));
  let applied = 0;
  const missed: string[] = [];
  const tidy = (t: string) => t.replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").replace(/\n +/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  for (const e of edits) {
    const old = (e.old ?? "").trim();
    if (!old) continue;
    let done = false;
    const fix = (t: string) => { if (done || !t.includes(old)) return t; done = true; return tidy(t.replace(old, e.new ?? "")); };
    out.posts = out.posts.map((p) => ({ ...p, text: fix(p.text) }));
    out.video_ideas = out.video_ideas.map((v) => ({ ...v, hook: fix(v.hook), covers: fix(v.covers) }));
    out.topics = out.topics.map((t) => ({ ...t, topic: fix(t.topic) }));
    out.known_for = fix(out.known_for);
    if (done) applied++; else missed.push(old);
  }
  return { w: out, applied, missed };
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
    photo_url: lead.photo, headline: lead.bio ? lead.bio.slice(0, 200) : yc.one_liner,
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

    // Email: find and verify (only "valid" ever gets email).
    try { email = await findEmail(spend, { fullName: name, domain, linkedinUrl: lead.linkedin_url }); }
    catch (e) { notes.push(`Email lookup failed: ${(e as Error).message}`); }
    if (email.email) {
      const again = await skipReason({ founderId, company: yc.name, domain, linkedinUrl: null, xUrl: null, email: email.email, industry: null, bio: "x".repeat(50) });
      if (again?.status === "do_not_contact") return finish("do_not_contact", `${again.reason} (matched on email)`);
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
      x_user_id: x?.id ?? null, x_last_post_url: x?.posts[0]?.url ?? null, x_last_post_date: x?.posts[0]?.date || null,
      linkedin_last_post_url: liPosts[0]?.url ?? null, linkedin_last_post_date: liPosts[0]?.published ?? null,
      photo_url: x?.photo?.replace("_normal", "_400x400") ?? lead.photo,
    });
   }
    const ids = new Set<string>([...research.facts.map((f: any) => f.id), ...research.voice_samples.map((q: any) => q.id)]);
    const companyFactIds = new Set<string>(research.facts.filter((f: any) => f.about !== "founder").map((f: any) => f.id));
    const theirIds = new Set<string>([...research.voice_samples.map((q: any) => q.id), ...research.facts.filter((f: any) => f.about === "founder").map((f: any) => f.id)]);
    const mode: PostMode = opts.postMode ?? (research.voice_samples.length < 3 ? "thin" : "full");

    // ---------- 4. Dates and messages ----------
    const window = settings.no_cold_email_window as { start: string; end: string; resume: string };
    const start = nextBatchStart(todayIst(), window);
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

    const judgeOnce = async (w: Written) => chatJson<any>(spend, judgeModel, JUDGE_PROMPT,
      `RESEARCH:\n${JSON.stringify({ facts: research.facts, voice_samples: research.voice_samples, opinions: research.opinions, already_posted: research.already_posted })}\n\nWRITTEN:\n${JSON.stringify({ hook: w.hook, email_line: `Loved your line about ${w.email_line} on ${w.where}.`, email_quote: quoteOk(w), known_for: w.known_for, topics: w.topics, video_ideas: w.video_ideas, posts: w.posts })}\n\nReturn only the JSON.`,
      { maxTokens: 3000, label: "judge" });

    const judgeChecksOf = (judge: any): CheckResult[] => {
      const pass = Number(settings.judge_pass_score ?? 4);
      return [
        { check: "hook_specific", pass: !!judge.hook_specific?.pass, detail: judge.hook_specific?.why ?? "", onFail: "rewrite" },
        { check: "not_website_or_generic", pass: Number(judge.not_generic?.score) >= pass, detail: `score ${judge.not_generic?.score}: ${judge.not_generic?.why ?? ""} ${judge.not_generic?.weakest ?? ""}`.trim(), onFail: "rewrite" },
        { check: "would_post_today", pass: Number(judge.would_post?.score) >= pass, detail: `score ${judge.would_post?.score}: ${judge.would_post?.why ?? ""} ${judge.would_post?.weakest ?? ""}`.trim(), onFail: "rewrite" },
        { check: "claims_supported", pass: !(judge.unsupported ?? []).length, detail: (judge.unsupported ?? []).map((u: any) => `${u.where}: "${u.claim}" (${u.problem})`).join("; "), onFail: "rewrite" },
      ];
    };

    /** Code checks plus the judge. `keep` carries judge results over from the previous pass. */
    const evaluate = async (w: Written, keep?: { checks: CheckResult[]; only: string[] }) => {
      const messages = buildMessages({
        group, firstName, company: yc.name, slug: row.slug, emailLine: w.email_line, where: w.where, emailQuote: quoteOk(w),
        xDmTopic: w.x_dm_topic, pilotPriceUsd: Number(settings.pilot_price_usd ?? 1000), pilotMonday: monday, dates,
        hasX, emailValid: email.status === "valid",
      });
      const code = codeChecks({
        w, ids, group, messages, emailStatus: email.status, postRule: POST_RULES[mode], companyFactIds, theirIds,
        identity: { name, company: yc.name, batch: yc.batch, ycNames: yc.founders.map((f) => f.name), ycCompany: yc.name, ycBatch: yc.batch },
      });
      let judge: any = null;
      let judgeChecks: CheckResult[] = [];
      if (w.hook) {
        judge = await judgeOnce(w);
        judgeChecks = judgeChecksOf(judge);
        if (keep) judgeChecks = judgeChecks.map((c) => keep.only.includes(c.check) ? c : keep.checks.find((k) => k.check === c.check) ?? c);
      }
      const all = [...code, ...judgeChecks];
      return { messages, checks: all, judge, failing: all.filter((c) => !c.pass && c.onFail !== "skip_email" && c.onFail !== "none") };
    };

    const write = (extra = "", label = "write") =>
      chatJson<Written>(spend, writeModel, writePrompt(group, mode), writerInput(extra), { maxTokens: 14000, label, effort: opts.effort });

    // ---------- 5. Write (strong model) and self-check ----------
    let written = await write();
    let result = await evaluate(written);
    const attempts: any[] = [{ step: "draft", checks: result.checks }];
    const isClaimsOnly = (r: typeof result) =>
      r.failing.some((c) => c.check === "claims_supported") && r.failing.every((c) => c.check === "claims_supported" || c.check === "would_post_today");

    if (!opts.noFixes) {
      // a) Anything besides unsupported claims: one full rewrite (hold-type failures are never rewritten).
      if (result.failing.length && !isClaimsOnly(result) && result.failing.every((c) => c.onFail === "rewrite")) {
        const problems = result.failing.map((c) => `- ${c.check}: ${c.detail}`).join("\n");
        written = await write(`PREVIOUS DRAFT:\n${JSON.stringify(written)}\n\nPROBLEMS FOUND (fix only these):\n${problems}`, "rewrite");
        result = await evaluate(written);
        attempts.push({ step: "rewrite", checks: result.checks });
      }
      // b) Unsupported claims: cut or rewrite only the flagged sentences, then re-run
      //    claims_supported and would_post_today once (Abhinav, Dec 14). The check stays strict.
      if (isClaimsOnly(result)) {
        const flagged = (result.judge?.unsupported ?? []).map((u: any) => `- ${u.where}: "${u.claim}" (${u.problem})`).join("\n");
        const repair = await chatJson<{ edits: { old: string; new: string }[] }>(spend, writeModel, REPAIR_PROMPT,
          `RESEARCH:\n${JSON.stringify({ facts: research.facts, voice_samples: research.voice_samples, opinions: research.opinions })}\n\nMATERIAL:\n${JSON.stringify({ known_for: written.known_for, topics: written.topics, video_ideas: written.video_ideas, posts: written.posts })}\n\nFLAGGED CLAIMS:\n${flagged}\n\nReturn only the JSON.`,
          { maxTokens: 3000, label: "repair", effort: opts.effort });
        const fixed = applyEdits(written, repair.edits ?? []);
        written = fixed.w;
        result = await evaluate(written, { checks: result.checks, only: ["claims_supported", "would_post_today"] });
        attempts.push({ step: "repair", edits: repair.edits, applied: fixed.applied, missed: fixed.missed, checks: result.checks });
      }
    }

    const plan = {
      header: group === "w27" ? `${firstName}, what you'd be known for by Demo Day` : `${firstName}, what you'd be known for over the next 90 days`,
      known_for: written.known_for,
      timeline: pilotTimeline(monday),
      pilot_monday: monday,
      offer: { pilot_usd: Number(settings.pilot_price_usd ?? 1000), monthly_usd: Number(settings.monthly_price_usd ?? 4000), capacity: settings.new_founders_per_month },
    };
    const passed = result.failing.length === 0;
    const steps = attempts.map((a) => a.step).join(", then ");
    const reason = passed ? null : `failed after ${steps}: ${result.failing.map((c) => `${c.check} (${c.detail})`).join("; ")}`;

    if (opts.dryRun) {
      await save({ cost_usd: +(prior + spend.total).toFixed(5) });
      return { founderId, status: passed ? "queued" : "held", reason, costUsd: +spend.total.toFixed(5), written, checks: { attempts, judge: result.judge, mode, messages: result.messages } };
    }
    return finish(passed ? "queued" : "held", reason, {
      hook: written.hook?.text ?? null, hook_source_url: written.hook?.source_url ?? null,
      assets: { post_mode: mode, email_quote: quoteOk(written), topics: written.topics, audience: written.audiences, video_ideas: written.video_ideas, posts: written.posts, email_line: written.email_line, where: written.where, x_dm_topic: written.x_dm_topic, x_dm_source: written.x_dm_source, plan },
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
