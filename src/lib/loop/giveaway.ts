// Makes the file a tutorial promises, then really uses it on a real public page, up to three rounds.
// A tester plays the person: it sends the exact prompts in the exact order, in new chats where the page
// says so. A separate checker reads what came back. If it still isn't good, the file is held and says why.
// Never approves anything: only Abhinav does, in the app.
import { randomUUID } from "node:crypto";
import { chat, chatJson } from "../llm";
import { Spend, SpendCapReached, FIRECRAWL_USD_PER_PAGE } from "../spend";
import { env, getSettings, insertRows, selectRows, updateRows } from "../supabase";
import { BASES } from "./bases";
import { VOICE } from "./voice";

export type Step = { title: string; how: string; text: string; new_chat: boolean };
export type Field = { key: string; lead: string; placeholder: string };
export type Page = {
  open: { h1: string; em: string; sub: string; button: string };
  fields: Field[]; steps: Step[]; after: string;
  skill: { path: string; say: string; text: string } | null;
  example: { source: string; url: string; before: string; after: string } | null;
  misses: string;
};
/** One message in the test. The code makes these from the page's own steps, so no step can be skipped. */
type Turn = { step: number; new_chat: boolean; send: string; fill: Record<string, string> };
type Test = { source: string; values: Record<string, string>; turns: Turn[]; planted: string[]; naive: string };

/** Real public pages the files are tried on. Never client data. */
export const SOURCES: Record<string, { url: string; name: string; what: string }> = {
  company: { url: "https://posthog.com/about", name: "PostHog's about page", what: "a real startup describing itself: use it for company facts, sales research, outreach, job posts" },
  week: { url: "https://handbook.gitlab.com/handbook/ceo/", name: "GitLab's public CEO handbook", what: "the real recurring jobs of a CEO: use it as someone's week or list of tasks" },
  support: { url: "https://posthog.com/handbook/support/customer-support", name: "PostHog's public support handbook", what: "how a real team does one repeating job: use it for turning a task into steps" },
  writing: { url: "https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing", name: "Wikipedia's Signs of AI writing", what: "what gives ai writing away: use it for writing rules" },
};

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function readPage(spend: Spend, url: string): Promise<string> {
  spend.check();
  const r = await fetch("https://api.firecrawl.dev/v2/scrape", { method: "POST", headers: { Authorization: `Bearer ${env("FIRECRAWL_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }) });
  if (!r.ok) throw new Error(`couldn't open the test page (${r.status})`);
  await spend.add("firecrawl", FIRECRAWL_USD_PER_PAGE, url);
  const text = String(((await r.json()) as any).data?.markdown ?? "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").trim();
  if (text.length < 500) throw new Error("the test page came back almost empty");
  return text.slice(0, 14000);
}

function readPlan(r: any): { page: Page; test: Test } {
  const p = r?.page ?? {}, t = r?.test ?? {};
  const steps: Step[] = (Array.isArray(p.steps) ? p.steps : []).map((s: any) => ({ title: str(s?.title), how: str(s?.how), text: str(s?.text), new_chat: s?.new_chat === true })).filter((s: Step) => s.text);
  return {
    page: {
      open: { h1: str(p.open?.h1), em: str(p.open?.em), sub: str(p.open?.sub), button: str(p.open?.button) || "Get the file" },
      fields: (Array.isArray(p.fields) ? p.fields : []).slice(0, 3).map((f: any) => ({ key: str(f?.key).replace(/\W/g, ""), lead: str(f?.lead), placeholder: str(f?.placeholder) })).filter((f: Field) => f.key),
      steps, after: str(p.after),
      skill: p.skill && str(p.skill.text) ? { path: str(p.skill.path), say: str(p.skill.say), text: `${str(p.skill.text)}\n` } : null,
      example: null, misses: str(p.misses),
    },
    test: {
      source: SOURCES[str(t.source)] ? str(t.source) : "company", values: t.values && typeof t.values === "object" ? t.values : {},
      turns: steps.flatMap((s, k) => {
        const u = (Array.isArray(t.steps) ? t.steps : []).find((x: any) => Number(x?.step) === k + 1) ?? {};
        const fill = Object.fromEntries(Object.entries(u.fill && typeof u.fill === "object" ? u.fill : {}).map(([a, b]) => [a, str(b)]));
        return [{ step: k, new_chat: s.new_chat, send: [`{{STEP}}`, str(u.add)].filter(Boolean).join("\n\n"), fill },
          ...(Array.isArray(u.replies) ? u.replies : []).slice(0, 4).map(str).filter(Boolean).map((send: string) => ({ step: k, new_chat: false, send, fill: {} }))];
      }),
      planted: (Array.isArray(t.planted) ? t.planted : []).map(str).filter(Boolean), naive: str(t.naive),
    },
  };
}

/** What the code can check without asking anyone. */
export function pageProblems(page: Page, test: Test, word: string): string[] {
  const out: string[] = [];
  const all = JSON.stringify({ ...page, example: null });
  if (!page.open.h1 || !page.open.em || !page.open.sub) out.push("The opening line is incomplete.");
  if (`${page.open.h1} ${page.open.em}`.length > 72) out.push(`The opening line is ${`${page.open.h1} ${page.open.em}`.length} letters. Keep h1 and em together under 50.`);
  if (!page.steps.length) out.push("There are no steps to copy.");
  if (page.steps.length > 6) out.push("More than 6 steps: too long to set up in ten minutes.");
  if (!page.misses) out.push("It doesn't say what it misses.");
  if (/[–—]/.test(all)) out.push("Has a long dash.");
  if (/\p{Extended_Pictographic}/u.test(all)) out.push("Has an emoji.");
  if (/unmuted|abhinav/i.test(all)) out.push("Names Unmuted or Abhinav inside the file.");
  if (page.steps.length && page.steps[0].new_chat) out.push('The first step has new_chat true. It is only for a later step.');
  const keys = new Set(page.fields.map((f) => f.key));
  for (const m of all.matchAll(/\[\[(\w+)\]\]/g)) if (!keys.has(m[1])) out.push(`[[${m[1]}]] has no field.`);
  for (const f of page.fields) if (!page.steps.some((s) => s.text.includes(`[[${f.key}]]`))) out.push(`The field "${f.key}" changes nothing.`);
  if (page.skill) {
    if (!/^---\nname: [a-z0-9-]+\ndescription: .+\n---\n/.test(page.skill.text) && /SKILL\.md$/.test(page.skill.path)) out.push("The skill file doesn't start with name and description between --- lines.");
    if (!/^(\.claude\/skills\/[a-z0-9-]+\/SKILL\.md|CLAUDE\.md)$/.test(page.skill.path)) out.push("The skill path must be .claude/skills/<name>/SKILL.md or CLAUDE.md.");
  }
  page.steps.forEach((s, k) => { for (const b of s.text.match(/\[paste[^\]\n]*\]/gi) ?? []) if (!test.turns.find((t) => t.step === k)?.fill[b]) out.push(`The test doesn't fill ${b} in step ${k + 1}.`); });
  if (!test.naive) out.push("There is no plain version to compare with.");
  void word;
  return [...new Set(out)];
}

type Run = { outputs: string[]; sent: string[]; naive: string };
async function tryIt(spend: Spend, model: string, page: Page, test: Test, pageText: string): Promise<Run> {
  const src = SOURCES[test.source];
  const step = (k: number) => page.steps[k]?.text.replace(/\[\[(\w+)\]\]/g, (_, key) => str(test.values[key]) || page.fields.find((f) => f.key === key)?.placeholder || key) ?? "";
  const outputs: string[] = [], sent: string[] = [];
  // The step goes in exactly as it's on the page. Only its blanks are filled, the way a person would.
  const put = (t: string) => t.replace(/\{\{PAGE\}\}/g, () => `(${src.url})\n${pageText}`).replace(/\{\{OUT(\d)\}\}/g, (_, n) => answers[Number(n) - 1] ?? "");
  const answers: string[] = [];   // the last answer in each step
  let history = "";
  for (const t of test.turns) {
    let own = step(t.step);
    for (const [blank, v] of Object.entries(t.fill)) own = own.split(blank).join(put(v));
    const msg = t.send.split("{{STEP}}").map(put).join(own);
    if (t.new_chat) history = "";
    sent.push(msg);
    const a = await chat(spend, model, "You are Claude in a normal chat with a founder. Answer their last message.", history ? `The chat so far:\n${history}\n\nTheir new message:\n${msg}` : msg, { maxTokens: 5000, label: "giveaway try" });
    outputs.push(a.trim()); answers[t.step] = a.trim();
    history += `\n[founder] ${msg}\n[you] ${a}\n`;
  }
  const naive = await chat(spend, model, "You are Claude in a normal chat with a founder.", put(test.naive), { maxTokens: 3000, label: "giveaway plain version" });
  return { outputs, sent, naive: naive.trim() };
}

const BUILD = `You make one free file for founders. It is shown on a very simple web page.

WHAT GOOD MEANS
1. It does one real job a founder has every week.
2. It works the first time, pasted exactly as it is.
3. Under ten minutes to set up. The steps work in the normal Claude app by copy and paste. If a Claude Code version helps, add it as "skill".
4. It says honestly what it misses.
5. It is exactly what the caption promises: no more and no less.

THE PAGE
- "open": the first screen. h1 + em make one short sentence, under 50 letters together: em is its last few words, like h1 "Make Claude check" and em "its own work." sub: two short plain sentences. button: like "Get the prompts".
- "fields": 0 to 3 blanks the reader fills once at the top. In steps write [[key]] and it is swapped in. Only use a field if it really saves work.
- "steps": 1 to 6. title: 2 to 5 words. how: one short line on what to do. text: the exact thing to copy. new_chat: true only when a later step must start in a new chat. Things they paste themselves are blanks with different names, like [paste the facts].
- "after": one or two sentences for when they're done.
- "skill": null, or path (.claude/skills/<name>/SKILL.md or CLAUDE.md), say (what to type to use it), and the full file text. A SKILL.md starts with --- name: --- lines.
- "misses": one or two honest sentences on what it gets wrong, in general words. No numbers and no stories about tests.
Two things that broke files before:
- When a later step pastes in an answer, the earlier step must end with: give me only the [thing], no notes before or after it.
- When a step asks for a list of problems, it must say: leave out everything that's fine.
Use the fewest steps that work. If the file is one thing to paste, it has one step.
Write the page for a stranger: normal capital letters, plain words, no long dashes, no emojis. Never name Unmuted or Abhinav. Don't promise it always works.`;

const JSON_BUILD = `{"page": {"open": {"h1":"","em":"","sub":"","button":""}, "fields": [{"key":"about","lead":"I'm writing about","placeholder":"a company"}], "steps": [{"title":"","how":"","text":"","new_chat":false}], "after":"", "skill": null, "misses":""},
"test": {"source":"company", "values": {"about":"PostHog"}, "steps": [{"step":1,"add":"","fill":{},"replies":[]}, {"step":2,"add":"","fill":{"[paste the facts]":"{{OUT1}}"},"replies":[]}], "planted": [], "naive": ""}}`;

async function build(spend: Spend, model: string, it: any, word: string, base: string | null, last: { page: Page; test: Test; problems: string[]; run: Run | null } | null, note: string | null) {
  const r = await chatJson(spend, model, `${VOICE}\n\n---\n\n${BUILD}`, `THE VIDEO
Title: ${it.title}
Spoken: ${it.body}
Caption: ${it.caption ?? ""}
The file it promises: ${it.giveaway ?? ""}
The word: "${word}"

${base ? `ABHINAV'S OWN STARTING VERSION. Keep it as close as you can. Change only what a problem or the page format needs:\n${base}\n` : ""}
${note ? `ABHINAV ASKED FOR THIS CHANGE:\n${note.slice(0, 1500)}\n` : ""}
THE TEST. Someone will send your steps to Claude for real, on a real public page.
- source: one of ${Object.entries(SOURCES).map(([k, s]) => `"${k}" (${s.name}: ${s.what})`).join(", ")}
- values: a value for each field that fits that page.
- steps: one entry for EVERY step on your page. The step's text is sent exactly as it is, in a new chat where you said so. You only give:
  "add": text the person would add under it, or "". Where a step asks Claude to open or read pages, add "The page:\\n{{PAGE}}", because the tester can't browse. {{PAGE}} becomes the text of the public page.
  "fill": what goes in each [paste ...] blank. {{OUT1}} is Claude's last answer in step 1.
  "replies": if Claude would then ask the person something, or the file only shows its worth after a correction, the next messages a founder would send. Otherwise [].
- If the file is a rules or instructions file: in "replies", send one small real task, then one correction in plain words, then the same kind of task again. The file worked if Claude wrote the correction down as a rule and kept to it. naive is then the first task alone. The tester can't edit files, so Claude showing the new rule line counts.
- planted: if the file's job is to catch mistakes, add two false sentences to what gets checked (like "fill": {"[paste the draft]": "{{OUT2}} They have 9,000 employees."}) and list both sentences here exactly. Otherwise [].
- naive: what someone would type without your file for the same job, with {{PAGE}} if it needs it. It is the "before".
${last ? `
YOUR LAST VERSION:
${JSON.stringify({ page: { ...last.page, example: undefined }, test: { ...last.test, turns: undefined } }, null, 1)}
${last.run ? `\nWHAT CLAUDE ANSWERED:\n${last.run.outputs.map((o, k) => `[${k + 1}] ${o.slice(0, 1800)}`).join("\n")}\n` : ""}
PROBLEMS TO FIX. Fix the file, not only the test:
${last.problems.map((p) => `- ${p}`).join("\n")}` : ""}

JSON only: ${JSON_BUILD}`, { maxTokens: 24000, label: "giveaway build" });
  return readPlan(r);
}

async function check(spend: Spend, model: string, it: any, page: Page, test: Test, run: Run, pageText: string) {
  const problems: string[] = [];
  // Mistakes put there on purpose must come back in the last answer.
  const last = norm(run.outputs.at(-1) ?? "");
  for (const p of test.planted) {
    const words = norm(p).split(" ");
    const hit = words.length < 4 ? last.includes(norm(p)) : words.some((_, k) => k + 4 <= words.length && last.includes(words.slice(k, k + 4).join(" ")));
    if (!hit) problems.push(`It missed a mistake put there on purpose: "${p.slice(0, 120)}"`);
  }
  // Links in the answers must be links that were really on the page.
  const known = `${pageText} ${SOURCES[test.source].url} ${run.sent.join(" ")}`;
  const fake = [...new Set(run.outputs.join("\n").match(/https?:\/\/[^\s)\]>"'`]+/g) ?? [])].map((u) => u.replace(/[.,;:]+$/, "")).filter((u) => !known.includes(u) && !known.includes(u.replace(/^https?:\/\/[^/]+/, "")));
  if (fake.length) problems.push(`Claude gave links that weren't on the page: ${fake.slice(0, 2).join(", ")}`);

  const r = await chatJson(spend, model, "You test free files before strangers get them. You didn't make this one. Be strict and fair. You only report.", `THE PROMISE (caption): ${it.caption}
THE FILE PROMISED: ${it.giveaway}

THE PAGE:
${JSON.stringify({ ...page, example: undefined }, null, 1)}

THE REAL PUBLIC PAGE IT WAS TRIED ON (${SOURCES[test.source].url}):
${pageText}

WHAT WAS SENT AND WHAT CAME BACK:
${run.sent.map((s, k) => `--- message ${k + 1}${test.turns[k].new_chat ? " (new chat)" : ""}\n${s.split(pageText).join("[the page text above]").slice(0, 12000)}\n--- answer ${k + 1}\n${run.outputs[k].slice(0, 9000)}`).join("\n")}

WITHOUT THE FILE, someone typed a plain request and got:
${run.naive.slice(0, 2500)}
${test.planted.length ? `\nMistakes put in on purpose: ${test.planted.join(" | ")}\n` : ""}
Answer each with yes or no and one short reason:
- works: did the whole thing do its job the first time? A small slip in an early step is fine if a later step catches it. Lines that are fine showing up in a list of problems is not fine.
- true: in the file's FINAL answer, is every claim about the company or page supported by the page? Ignore the plain request, planted mistakes, and mistakes an earlier answer made that the final answer catches.
- quick: could someone who has never used Claude Code follow the page in ten minutes?
- match: is the file exactly what the caption promises?
- better: does the file give the person something the plain request doesn't (caught mistakes, a rule kept, their own details, links they can check)? Shorter is not worse.
- honest: does "misses" name a real limit, without claiming anything that didn't happen here?
Then copy the most telling part of the plain answer into "before" and of the file's result into "after": exact words, 1 to 6 lines, under 500 letters each.
JSON only: {"works":{"ok":true,"why":""},"true":{"ok":true,"why":""},"quick":{"ok":true,"why":""},"match":{"ok":true,"why":""},"better":{"ok":true,"why":""},"honest":{"ok":true,"why":""},"before":"","after":""}`, { maxTokens: 4000, label: "giveaway check" });
  const names: Record<string, string> = { works: "Didn't work the first time", true: "Said something the page doesn't prove", quick: "Too hard to set up", match: "Doesn't match the caption", better: "Not better than a plain request", honest: "Isn't honest about what it misses" };
  for (const [k, label] of Object.entries(names)) if (r?.[k]?.ok !== true) problems.push(`${label}: ${str(r?.[k]?.why).slice(0, 240) || "no reason given"}`);
  // The example on the page is always the real words, never a tidied version.
  const real = (want: string, from: string) => { const t = str(want); return t && t.length <= 700 && norm(from).includes(norm(t)) ? t : `${from.slice(0, 420).replace(/\s+\S*$/, "")} ...`; };
  return { problems, before: real(r?.before, run.naive), after: real(r?.after, run.outputs.at(-1) ?? "") };
}

const slugOf = (w: string) => norm(w).replace(/ /g, "-").slice(0, 40) || "file";
async function freeSlug(word: string, itemId: string): Promise<string> {
  for (let k = 1; k < 30; k++) {
    const slug = k === 1 ? slugOf(word) : `${slugOf(word)}-${k}`;
    const taken = ((await selectRows("loop_giveaways", `select=item_id&slug=eq.${slug}`)) as any[])[0];
    if (!taken || taken.item_id === itemId) return slug;
  }
  throw new Error("no free page address");
}

/** Makes (or makes again) the file for one tutorial. */
export async function makeGiveaway(itemId: string, note: string | null = null): Promise<{ status: string; reason?: string; cost: number; rounds: number }> {
  const it = ((await selectRows("loop_items", `select=*&id=eq.${itemId}`)) as any[])[0];
  const word = it?.caption?.match(/comment\s+["“']([^"”']{1,20})["”']/i)?.[1]?.trim();
  if (!it || it.format !== "tutorial" || !word) return { status: "none", reason: "That post doesn't promise a file.", cost: 0, rounds: 0 };
  const now = () => new Date().toISOString();
  let row = ((await selectRows("loop_giveaways", `select=*&item_id=eq.${itemId}`)) as any[])[0];
  if (!row) row = (await insertRows("loop_giveaways", { week: it.week, item_id: itemId, word, slug: await freeSlug(word, itemId), promise: it.giveaway ?? "", status: "held", reason: "Starting" }))[0];
  const claim = { status: "making", reason: "Making the first version", started_at: now() };
  const got = (await updateRows("loop_giveaways", `id=eq.${row.id}&status=in.(held,ready)`, claim)).length
    || (await updateRows("loop_giveaways", `id=eq.${row.id}&status=eq.making&started_at=lt.${new Date(Date.now() - 30 * 60_000).toISOString()}`, claim)).length;
  if (!got) return { status: row.status, reason: "It's approved or already being made.", cost: 0, rounds: 0 };
  const say = (reason: string) => updateRows("loop_giveaways", `id=eq.${row.id}`, { reason });

  const s = await getSettings();
  const write = String(s.model_write ?? "anthropic/claude-sonnet-5.5"), judge = String(s.model_judge ?? "anthropic/claude-haiku-5.5");
  const spend = new Spend(randomUUID(), null, Number(s.loop_giveaway_cap_usd ?? 1));
  const tests: any[] = [];
  let last: { page: Page; test: Test; problems: string[]; run: Run | null } | null = null, best: Page | null = null, reason = "";
  const base = note && row.page ? JSON.stringify({ ...row.page, example: undefined }, null, 1) : BASES[word.toLowerCase()] ?? null;
  const pages: Record<string, string> = {};
  let status: "ready" | "held" = "held", tried = 0;
  try {
    for (let k = 0; k < 6 && tried < 3; k++) {
      const { page, test } = await build(spend, write, it, word, base, last, note);
      const quick = pageProblems(page, test, word);
      if (quick.length) { last = { page, test, problems: quick, run: null }; best ??= page; continue; }   // a slip in the format isn't a test round
      tried++;
      await say(`Test ${tried} of 3 on ${SOURCES[test.source].name}`);
      pages[test.source] ??= await readPage(spend, SOURCES[test.source].url);
      const run = await tryIt(spend, write, page, test, pages[test.source]);
      const c = await check(spend, judge, it, page, test, run, pages[test.source]);
      page.example = { source: SOURCES[test.source].name, url: SOURCES[test.source].url, before: c.before, after: c.after };
      best = page;
      tests.push({ round: tried, at: now(), source: SOURCES[test.source].url, planted: test.planted, problems: c.problems, turns: run.sent.map((m, i) => ({ sent: m.split(pages[test.source]).join("[the page text]").slice(0, 2500), got: run.outputs[i].slice(0, 5000) })) });
      if (!c.problems.length) { status = "ready"; reason = ""; break; }
      last = { page, test, problems: c.problems, run };
      reason = `Not good enough after ${tried} test${tried === 1 ? "" : "s"}. ${c.problems.slice(0, 3).join(" ")}`;
    }
    if (status === "held" && !reason) reason = `Couldn't make a version worth testing. ${last?.problems.slice(0, 3).join(" ") ?? ""}`;
  } catch (e) {
    status = "held";
    reason = e instanceof SpendCapReached ? `Stopped at the $${spend.capUsd} limit. ${last?.problems.slice(0, 2).join(" ") ?? ""}` : `Stopped: ${(e as Error).message.slice(0, 240)}`;
  }
  await updateRows("loop_giveaways", `id=eq.${row.id}`, { status, reason: reason || null, ...(best ? { page: best } : {}), tests, word, promise: it.giveaway ?? "", cost_usd: +(Number(row.cost_usd ?? 0) + spend.total).toFixed(4) });
  return { status, reason, cost: +spend.total.toFixed(4), rounds: tried };
}
