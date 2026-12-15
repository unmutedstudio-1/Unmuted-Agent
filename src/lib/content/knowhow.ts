// Refills the know-how bank (ported from the old app's agent/knowhow.py): searches the web with Exa,
// keeps only insights a sharp founder wouldn't already know, each proven by a sentence on the page.
// Runs from the content writer when fewer than 12 unused items are left, at most once a week.

import { chatJson } from "../llm";
import { Spend } from "../spend";
import { exaSearch } from "../tools";
import { addDays, todayIst } from "../dates";
import { getSettings, insertRows, selectRows } from "../supabase";

const QUERIES = [
  "how the X (Twitter) recommendation algorithm actually ranks posts, from the open sourced code",
  "X algorithm: weight of replies, reposts, likes, bookmarks and dwell time in ranking",
  "what happens to reach on X when a post contains an external link, data",
  "X images vs text-only posts vs video: impressions and engagement data",
  "LinkedIn feed algorithm changes and what actually gets reach, data from analysing many posts",
  "LinkedIn post formats compared: text, image, carousel, video, poll reach and engagement data",
  "LinkedIn dwell time, comments in the first hour and the golden hour: what the data shows",
  "LinkedIn external links in posts or comments: effect on reach, tested",
  "analysis of viral founder posts on X and LinkedIn: hook length, first line and structure data",
  "A/B tests of social media hooks and first lines: what measurably increased views",
  "B2B buyers research vendors through founder content and social media before talking to sales, survey data",
  "how investors use a founder's X and LinkedIn presence before taking a meeting",
  "how to get your startup cited and recommended by ChatGPT and AI search engines",
  "what sources ChatGPT and Perplexity cite most: Reddit, LinkedIn, YouTube share data",
  "founder-led content that generated inbound pipeline: specific numbers from B2B startups",
  "short-form video for B2B founders: what the numbers say about reach and leads",
  "founder short video on LinkedIn and X: completion rate, length and hook data",
  "personal brand of founders and startup hiring: candidates checking founder social profiles, survey data",
  "Demo Day and fundraising: how founders used content and social to get investor meetings, numbers",
];

const EXTRACT = `You mine web pages for know-how that will make a funded founder (often a YC founder) stop and
think "wait, why didn't i know this". These become the raw material for Abhinav's posts, so the bar is high.

Abhinav's lane is content, short video and getting known: how X, LinkedIn and other platforms distribute
posts, what formats, hooks and habits the data favours, how founders get seen by buyers, investors and hires
through content, and visibility in AI search. Anything outside that lane is rejected.

KEEP an insight only if all of these are true: it's in the lane; it's specific (a mechanism, a number, an
exact format, a threshold, a test result); a smart founder probably doesn't know it; a founder could change
something this week because of it; the page states it clearly and you can quote the exact sentence; it makes
sense with no names attached. Reject common advice (be consistent, know your audience, add value, tell
stories, build in public, hooks matter, post more), vague trends, product pitches and anything in the bank.

Return ONLY JSON: {"insights": [{"page": 1, "text": "one or two plain sentences, numbers exactly as the page has them, no names", "why": "why most founders miss it", "quote": "the exact sentence from the page"}]}
Usually 0 to 3 per page. An empty list is fine.`;

const norm = (s: string) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export async function refillKnowhow(opts: { queries?: number } = {}): Promise<string> {
  const s = await getSettings();
  const spend = new Spend(`knowhow-${todayIst()}`, null, 0.2, { exaSearches: opts.queries ?? 6, exaPages: 0, firecrawlPages: 0 });
  const since = addDays(todayIst(), -540);
  const pages: { url: string; title: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const q of [...QUERIES].sort(() => Math.random() - 0.5).slice(0, opts.queries ?? 6)) {
    const hits = await exaSearch(spend, q, { num: 4, maxChars: 4000, since }).catch(() => []);
    for (const h of hits) if (!seen.has(h.url) && (h.text ?? "").length >= 400) { seen.add(h.url); pages.push({ url: h.url, title: h.title, text: h.text }); }
  }
  if (!pages.length) return "no pages found";
  const bank = (await selectRows("knowhow", "select=text&order=id.desc&limit=120")) as any[];
  const have = new Set(bank.map((b) => norm(b.text)));
  let added = 0;
  for (let i = 0; i < pages.length; i += 6) {
    const batch = pages.slice(i, i + 6);
    const user = `ALREADY IN THE BANK (don't repeat these):\n${bank.slice(0, 80).map((b) => `- ${b.text}`).join("\n")}\n\n` +
      batch.map((p, j) => `PAGE ${j + 1}\nURL: ${p.url}\nTITLE: ${p.title}\nTEXT:\n${p.text}`).join("\n\n");
    const r = await chatJson<{ insights: any[] }>(spend, String(s.model_research), EXTRACT, user, { maxTokens: 3000, label: "knowhow" }).catch(() => null);
    for (const f of r?.insights ?? []) {
      const page = batch[Number(f.page) - 1];
      const text = String(f.text ?? "").trim(), quote = String(f.quote ?? "").trim();
      // Proof check: the quote must really be on the page, or the insight is dropped.
      if (!page || !text || !quote || !norm(page.text).includes(norm(quote)) || have.has(norm(text))) continue;
      await insertRows("knowhow", { text: text.slice(0, 600), why: String(f.why ?? "").slice(0, 300), quote: quote.slice(0, 600), source_url: page.url, source_title: page.title.slice(0, 200), origin: "research" });
      have.add(norm(text));
      added++;
    }
  }
  return `${added} new from ${pages.length} pages ($${spend.total.toFixed(3)})`;
}
