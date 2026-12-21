// The content writer (section 13): at 21:00 IST it writes the next day's 4 to 5 X posts and 1 LinkedIn
// post, checks every one, rewrites a failing post once, and holds it (an empty slot) if it still fails.
// The posts show on Today for the veto window and go out on schedule only while posting is on.

import { chatJson } from "../llm";
import { Spend } from "../spend";
import { getSettings, insertRows, selectRows, updateRows } from "../supabase";
import { addDays, weekday, type Ymd } from "../dates";
import { BUSINESS_FACTS_FILE } from "./assets.generated";
import { CHECKER, LI_MAGNET_JOB, LI_WRITER, PICKER, REPEATS, REWRITER, X_WRITER } from "./prompts";
import { codeCheck, type Platform } from "./rules";

type Kind = "how_to" | "opinion" | "list" | "client_lesson" | "lead_magnet" | "other";
type Src = { id: string; text: string };
export type Draft = {
  n: number; platform: Platform; kind: Kind; topic: string; hook_type: string; body: string; sources: string[];
  problems: string[]; score?: number; why?: string; rewritten?: boolean;
};

const KINDS = new Set(["how_to", "opinion", "list", "client_lesson", "lead_magnet", "other"]);
const clean = (t: string) => String(t ?? "").replace(/\r\n/g, "\n").replace(/[–—]/g, ", ").trim();

/** The business facts as b ids, from content/business_facts.md. */
export function businessFacts(): Src[] {
  return BUSINESS_FACTS_FILE.split("\n").map((l) => l.match(/^b(\d+):\s*(.+)$/)).filter(Boolean)
    .map((m) => ({ id: `b${m![1]}`, text: m![2].trim() }));
}

/** When each slot of a post day goes out (13.1). X runs through the US day: IST times before noon
 *  belong to the next calendar day. A few minutes of jitter, fixed per day, so it never posts on the
 *  same exact minute. LinkedIn: 12:30 on Mon, Wed and Fri, 19:30 otherwise. */
export function slotTimes(day: Ymd, s: Record<string, unknown>): { x: { slot: string; at: Date }[]; li: { slot: string; at: Date } } {
  const xs = (s.content_x_slots as string[] | undefined) ?? ["18:45", "21:45", "00:15", "02:45", "05:30"];
  const seed = Number(day.replace(/-/g, "")) % 997;
  const at = (d: Ymd, hm: string, jitterKey: number) => {
    const [h, m] = hm.split(":").map(Number);
    const jitter = (seed * 31 + jitterKey * 17) % 15;
    return new Date(Date.parse(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:30`) + jitter * 60_000);
  };
  const x = xs.map((hm, k) => ({ slot: `x${k + 1}`, at: at(Number(hm.split(":")[0]) < 12 ? addDays(day, 1) : day, hm, k) }));
  const magnetDay = [1, 3, 5].includes(weekday(day));
  const liHm = String(magnetDay ? s.content_li_slot_magnet ?? "12:30" : s.content_li_slot ?? "19:30");
  return { x, li: { slot: "li", at: at(day, liHm, 9) } };
}

async function material(test: boolean) {
  const kh = ((await selectRows("knowhow", "select=id,text,quote,origin,used&order=used.asc,id.desc&limit=200")) as any[])
    .map((k) => ({ ...k, r: Math.random() }))
    .sort((a, b) => a.used - b.used || (a.origin === "research" ? 1 : 0) - (b.origin === "research" ? 1 : 0) || a.r - b.r)
    .slice(0, 16);
  const ideas = (await selectRows("content_ideas", "select=id,text&used_at=is.null&order=created_at.asc&limit=4")) as any[];
  const recent = ((await selectRows("content_posts",
    "select=text,platform&status=in.(posted,scheduled)&order=created_at.desc&limit=80")) as any[])
    .map((p) => `${p.platform}: ${String(p.text ?? "").split("\n").find((l: string) => l.trim()) ?? ""}`).slice(0, 60);
  const since = encodeURIComponent(new Date(Date.now() - 14 * 86400_000).toISOString());
  const used = ((await selectRows("content_posts",
    `select=topic,text&origin=eq.agent&is_test=eq.false&status=in.(posted,scheduled)&created_at=gte.${since}&order=created_at.desc&limit=90`)) as any[])
    .map((p) => `${p.topic ?? "?"} | ${String(p.text ?? "").split("\n").find((l: string) => l.trim()) ?? ""}`);
  const tally = await topicTally().catch(() => []);
  const sources: Src[] = [
    ...kh.map((k) => ({ id: `k${k.id}`, text: `${k.origin === "research" ? "" : "[Abhinav's own] "}${k.text}${k.quote ? ` (source says: "${k.quote}")` : ""}` })),
    ...businessFacts(),
    ...ideas.map((i) => ({ id: `i${i.id}`, text: `[Abhinav's own idea] ${i.text}` })),
  ];
  const ownStory = ideas.length > 0 || kh.some((k) => k.origin !== "research");
  const block = (title: string, rows: string[]) => `${title}:\n${rows.length ? rows.join("\n") : "(none)"}`;
  const context = [
    block("IDEAS", ideas.map((i) => `i${i.id}: ${i.text}`)),
    block("KNOW-HOW", kh.map((k) => `k${k.id}: ${k.origin === "research" ? "" : "[Abhinav's own] "}${k.text}`)),
    block("BUSINESS FACTS", businessFacts().map((b) => `${b.id}: ${b.text}`)),
    block("USED UP (topic | first line of every post in the last 14 days)", used),
    block("RECENT HOOKS", recent),
    block("TOPICS THAT BROUGHT FOUNDERS (last 4 weeks)", tally.map((t) => `${t.topic}: ${t.founders} founder${t.founders === 1 ? "" : "s"}`)),
  ].join("\n\n");
  return { kh, ideas, sources, context, ownStory, test, used };
}

const sourceText = (ids: string[], all: Src[]) => ids.map((id) => all.find((s) => s.id === id)?.text ?? "").join("\n");

/** One sentence per line with a blank line after it (x_style.md): a post written as one block of lines gets its
 *  blank lines back. Numbered or "> " list lines stay together. */
const spaceX = (t: string) => /\n\n/.test(t) || t.split("\n").length < 4 ? t
  : t.split("\n").map((l, k, a) => (k < a.length - 1 && !(/^\s*(\d+[.)]|>|-)\s/.test(l) && /^\s*(\d+[.)]|>|-)\s/.test(a[k + 1] ?? "")) ? `${l}\n` : l)).join("\n");

/** X is all lowercase (x_style.md section 1), names included; acronyms like AI or YC stay. A mechanical fix, not a hold. */
export const lowerX = (t: string) => spaceX(t).replace(/\b([A-Z])([a-z]+(?:[A-Z][a-z]+)*)\b/g, (w) => w.toLowerCase()).replace(/\bI\b/g, "i");

function toDraft(p: any, n: number, platform: Platform): Draft {
  const body = clean(p?.body);
  return {
    n, platform, kind: (KINDS.has(p?.kind) ? p.kind : "other") as Kind, topic: clean(p?.topic).slice(0, 120),
    hook_type: clean(p?.hook_type).slice(0, 40), body: platform === "x" ? lowerX(body) : body.replace(/^\s*([a-z])/, (c) => c.toUpperCase()),
    sources: Array.isArray(p?.sources) ? p.sources.map(String).filter((x: string) => /^[kbi]\d+$/.test(x)) : [], problems: [],
  };
}

/** Code checks, then one model check over all drafts (cheap judge model). Fills each draft's problems. */
/** The business facts are always true, so every check sees them, cited or not. */
const withFacts = (ids: string[]) => [...new Set([...ids, ...businessFacts().map((b) => b.id)])];

async function check(spend: Spend, model: string, drafts: Draft[], all: Src[], magnetOffer: boolean): Promise<void> {
  for (const d of drafts) d.problems = codeCheck(d, sourceText(withFacts(d.sources), all), { magnetOffer: magnetOffer && d.kind === "lead_magnet" });
  const user = drafts.map((d) => `POST ${d.n} (${d.platform}, ${d.kind})\n${d.body}\nSOURCES:\n${withFacts(d.sources).map((id) => `${id}: ${all.find((s) => s.id === id)?.text ?? "(unknown id)"}`).join("\n") || "(none)"}`).join("\n\n---\n\n");
  try {
    const r = await chatJson<{ flags: { n: number; problem: string }[] }>(spend, model, CHECKER, user, { maxTokens: 1500, label: "content-check" });
    for (const f of r?.flags ?? []) drafts.find((d) => d.n === Number(f.n))?.problems.push(`model check: ${clean(f.problem)}`);
  } catch (e) {
    for (const d of drafts) d.problems.push(`model check didn't run: ${(e as Error).message.slice(0, 80)}`);
  }
}

/** Flags drafts that retell a post from the last 14 days, or each other, in different words. */
async function checkRepeats(spend: Spend, model: string, drafts: Draft[], used: string[]): Promise<void> {
  if (!drafts.length) return;
  const r = await chatJson<{ repeats: { n: number; of: string }[] }>(spend, model, REPEATS,
    `ALREADY POSTED:\n${used.join("\n") || "(none)"}\n\nDRAFTS:\n${drafts.map((d) => `DRAFT ${d.n} (${d.topic})\n${d.body}`).join("\n\n---\n\n")}`,
    { maxTokens: 800, label: "content-repeats" }).catch(() => null);
  for (const x of r?.repeats ?? []) drafts.find((d) => d.n === Number(x.n))?.problems.push(
    `repeats a recent post (${clean(x.of).slice(0, 100)}): write about a completely different situation and lesson, not a reworded version`);
}

/** One rewrite of a failing draft (strong model), then checked again. */
async function rewriteOnce(spend: Spend, s: Record<string, unknown>, d: Draft, all: Src[], magnetOffer: boolean): Promise<Draft> {
  const r = await chatJson<{ body: string; topic?: string }>(spend, String(s.model_write), REWRITER,
    `PLATFORM: ${d.platform}\nPROBLEMS:\n${d.problems.map((p) => `- ${p}`).join("\n")}\n\nSOURCES:\n${withFacts(d.sources).map((id) => `${id}: ${all.find((x) => x.id === id)?.text ?? ""}`).join("\n") || "(none)"}\n\nPOST:\n${d.body}\n\nIn the JSON also return "topic": a few words on what the new version is about.`,
    { maxTokens: 1200, label: "content-rewrite" }).catch(() => null);
  const body = clean(r?.body ?? d.body);
  const fixed: Draft = { ...d, topic: clean(r?.topic ?? "").slice(0, 120) || d.topic, body: d.platform === "x" ? lowerX(body) : body, problems: [], rewritten: true };
  await check(spend, String(s.model_judge ?? s.model_research), [fixed], all, magnetOffer);
  return fixed;
}

export type WriteSummary = { drafts?: { n: number; kind: string; score?: number; problems: string[] }[]; day: Ymd; x: { kind: string; status: string; score?: number; note?: string }[]; linkedin: { status: string; note?: string } | null; costUsd: number; skipped?: string };

/** Writes and saves the posts for one post day. Safe to call twice: a day already written is skipped. */
export async function writeDay(day: Ymd, opts: { test?: boolean } = {}): Promise<WriteSummary> {
  const test = !!opts.test;
  const done = await selectRows("content_posts", `select=id&post_day=eq.${day}&origin=eq.agent&is_test=eq.${test}&limit=1`);
  if (done.length) return { day, x: [], linkedin: null, costUsd: 0, skipped: `posts for ${day} are already written` };
  const s = await getSettings();
  const spend = new Spend(`content-${day}${test ? "-test" : ""}`, null, Number(s.content_daily_cap_usd ?? 0.6));
  const m = await material(test);
  const judge = String(s.model_judge ?? s.model_research);
  const slots = slotTimes(day, s);
  const rows: Record<string, unknown>[] = [];
  const summary: WriteSummary = { day, x: [], linkedin: null, costUsd: 0 };

  // ---- X: drafts, checks, scores, then one of each kind (13.2a) ----
  const job = `THE JOB: write exactly the 5 X posts that go out on ${day}, no spares. 1 data post from the KNOW-HOW bank (how_to or list, citing its k id). 4 voice posts with no platform statistics: 2 client_lesson (an unnamed founder scene, ideas first if there are any), 1 opinion, and 1 how_to or list from his own experience (this one may use a second KNOW-HOW item instead, only if it is clearly the more useful post).`;
  const xr = await chatJson<{ posts: any[] }>(spend, String(s.model_write), X_WRITER, `DATE: ${day}\n${job}\n\n${m.context}`, { maxTokens: 5000, label: "content-x" });
  const drafts = (xr?.posts ?? []).slice(0, 12).map((p, k) => toDraft(p, k + 1, "x")).filter((d) => d.body);
  await check(spend, judge, drafts, m.sources, false);
  await checkRepeats(spend, judge, drafts, m.used);
  const passing = drafts.filter((d) => !d.problems.length);
  summary.drafts = drafts.map((d) => ({ n: d.n, kind: d.kind, problems: d.problems }));
  if (passing.length) {
    const sr = await chatJson<{ scores: { n: number; score: number; why: string }[] }>(spend, judge, PICKER,
      passing.map((d) => `DRAFT ${d.n} (${d.kind})\n${d.body}`).join("\n\n---\n\n"), { maxTokens: 1200, label: "content-pick" }).catch(() => null);
    for (const sc of sr?.scores ?? []) { const d = passing.find((x) => x.n === Number(sc.n)); if (d) { d.score = Number(sc.score); d.why = clean(sc.why); } }
  }
  // Only what's needed (Abhinav, Dec 15): the writer writes the day's 5 posts. Each one that passes the
  // checks and scores 5 or more goes out. One that fails, or scores under 5, gets one rewrite; if it still
  // fails, it's held and its slot stays empty.
  const picks: Draft[] = [];
  const held: Draft[] = [];
  for (const d of drafts.slice(0, 5)) {
    if (!d.problems.length && (d.score ?? 0) >= 5) { picks.push(d); continue; }
    if (!d.problems.length) d.problems = [`weak (${d.score ?? "?"}/10): ${d.why ?? "scored low"}`];
    const fixed = await rewriteOnce(spend, s, d, m.sources, false);
    if (fixed.problems.length) { held.push(fixed); continue; }
    picks.push({ ...fixed, score: fixed.score ?? 6, why: "passed after one rewrite" });
  }

  for (const d of drafts) { const x = summary.drafts?.find((y) => y.n === d.n); if (x) x.score = d.score; }
  picks.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  picks.forEach((d, k) => {
    const slot = slots.x[k];
    rows.push(row(d, day, slot.slot, slot.at, "scheduled", `score ${d.score ?? "?"}/10${d.why ? `: ${d.why}` : ""}${d.rewritten ? " (rewritten once)" : ""}`, test, m));
    summary.x.push({ kind: d.kind, status: "scheduled", score: d.score });
  });
  // Every draft that didn't make it is kept as rejected, with its reason, so Abhinav can see them (Dec 15).
  const rewrittenFrom = new Set(held.map((h) => h.n).concat(picks.filter((p) => p.rewritten).map((p) => p.n)));
  for (const d of drafts.filter((x) => !picks.some((p) => p.n === x.n) && !rewrittenFrom.has(x.n))) {
    const why = d.problems.length ? `failed the check: ${d.problems.join("; ")}` : `not picked: scored ${d.score ?? "?"}/10${d.why ? `, ${d.why}` : ""}`;
    rows.push(row(d, day, null, null, "rejected", why.slice(0, 900), test, m));
  }
  for (const d of held) {
    rows.push(row(d, day, null, null, "held", `held after one rewrite: ${d.problems.join("; ")}`.slice(0, 900), test, m));
    summary.x.push({ kind: d.kind, status: "held", note: d.problems[0] });
  }

  // ---- LinkedIn: one post; on Mon, Wed and Fri the lead magnet, once plan pages are live (13.3) ----
  const magnet = [1, 3, 5].includes(weekday(day)) && s.plan_pages_live === true;
  const lr = await chatJson<{ post: any }>(spend, String(s.model_write), LI_WRITER,
    `DATE: ${day}\nTHE JOB: ${magnet ? LI_MAGNET_JOB : "one normal post (no lead magnet offer: plan pages aren't live yet, or it isn't a lead magnet day). Make it a voice post most days: a story from his work with founders or an opinion he holds, with no platform statistics. Use a KNOW-HOW item only when it is clearly the best idea today."}\n\n${m.context}`,
    { maxTokens: 2000, label: "content-linkedin" }).catch(() => null);
  if (lr?.post) {
    let li = toDraft(lr.post, 1, "linkedin");
    if (!magnet && li.kind === "lead_magnet") li.kind = "other";
    await check(spend, judge, [li], m.sources, magnet);
    await checkRepeats(spend, judge, [li], m.used);
    if (li.problems.length) li = await rewriteOnce(spend, s, li, m.sources, magnet);
    const ok = !li.problems.length;
    rows.push(row(li, day, "li", slots.li.at, ok ? "scheduled" : "held",
      ok ? `passed${li.rewritten ? " after one rewrite" : ""}` : `held after one rewrite: ${li.problems.join("; ")}`.slice(0, 900), test, m));
    summary.linkedin = { status: ok ? "scheduled" : "held", note: ok ? undefined : li.problems[0] };
  } else summary.linkedin = { status: "held", note: "the writer returned nothing" };

  const per = rows.length ? Math.round((spend.total / rows.length) * 10000) / 10000 : 0;
  if (rows.length) await insertRows("content_posts", rows.map((r) => ({ ...r, cost_usd: per })));
  if (!test) {
    // Know-how and ideas count as used only for real posts, so a test never burns the bank.
    const used = rows.filter((r) => r.status === "scheduled").flatMap((r) => r.sources as string[]);
    for (const id of used.filter((x) => x.startsWith("k"))) {
      const k = m.kh.find((x) => `k${x.id}` === id);
      if (k) await updateRows("knowhow", `id=eq.${k.id}`, { used: Number(k.used) + 1 });
    }
    for (const id of used.filter((x) => x.startsWith("i"))) await updateRows("content_ideas", `id=eq.${id.slice(1)}`, { used_at: new Date().toISOString() });
  }
  summary.costUsd = Math.round(spend.total * 10000) / 10000;
  return summary;
}

function row(d: Draft, day: Ymd, slot: string | null, at: Date | null, status: string, note: string, test: boolean, m: { ideas: any[] }) {
  const idea = d.sources.find((x) => x.startsWith("i"));
  return {
    platform: d.platform, kind: d.kind, topic: d.topic || null, hook_type: d.hook_type || null, text: d.body,
    sources: d.sources, status, check_notes: note, post_day: day, slot, slot_at: at?.toISOString() ?? null,
    idea_from_inbox: !!idea, idea_id: idea && m.ideas.some((i) => `i${i.id}` === idea) ? Number(idea.slice(1)) : null,
    origin: "agent", is_test: test,
  };
}

/** 13.2a "learn from founders, not likes": founders who followed, visited or engaged within 24 hours
 *  after a post are credited to that platform's latest post before them. Totals per topic, 4 weeks. */
export async function topicTally(days = 28): Promise<{ topic: string; founders: number }[]> {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const posts = (await selectRows("content_posts",
    `select=id,platform,topic,posted_at&status=eq.posted&origin=eq.agent&posted_at=gte.${encodeURIComponent(since)}&order=posted_at.asc`)) as any[];
  if (!posts.length) return [];
  const sig = (await selectRows("signals",
    `select=kind,seen_at,founder_id&kind=in.(x_follow_back,li_profile_view,post_engaged)&seen_at=gte.${encodeURIComponent(since)}`)) as any[];
  const warm = (await selectRows("warm_inbound",
    `select=platform,signal_kind,seen_at&yc_company_slug=not.is.null&is_test=eq.false&seen_at=gte.${encodeURIComponent(since)}`)) as any[];
  const events = [
    ...sig.map((x) => ({ platform: x.kind === "li_profile_view" ? "linkedin" : "x", at: Date.parse(x.seen_at) })),
    ...warm.map((x) => ({ platform: x.platform, at: Date.parse(x.seen_at) })),
  ];
  const count = new Map<string, number>();
  for (const e of events) {
    const p = [...posts].reverse().find((q) => q.platform === e.platform && Date.parse(q.posted_at) <= e.at && e.at - Date.parse(q.posted_at) <= 86400_000);
    if (p?.topic) count.set(p.topic, (count.get(p.topic) ?? 0) + 1);
  }
  return [...count.entries()].map(([topic, founders]) => ({ topic, founders })).sort((a, b) => b.founders - a.founders).slice(0, 8);
}
