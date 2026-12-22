// Makes the file a tutorial promises, then really uses it on a real public page, up to three rounds.
// A tester plays the person: it sends the exact prompts in the exact order, in new chats where the page
// says so. A separate checker reads what came back. If it still isn't good, the file is held and says why.
// Never approves anything: only Abhinav does, in the app.
import { randomUUID } from "node:crypto";
import { chat, chatJson } from "../llm";
import { Spend, SpendCapReached, FIRECRAWL_USD_PER_PAGE } from "../spend";
import { env, getSettings, insertRows, selectRows, updateRows } from "../supabase";
import TESTED from "../../../content/loop/files.json";
import { BASES } from "./bases";
import { VOICE } from "./voice";

export type Step = { title: string; how: string; text: string; new_chat: boolean };
export type Field = { key: string; lead: string; placeholder: string };
export type Page = {
  open: { h1: string; em: string; sub: string; button: string };
  fields: Field[]; steps: Step[]; after: string;
  skill: { path: string; say: string; text: string } | null;
  example: { source: string; url: string; before: string; after: string; note?: string } | null;
  misses: string;
};
/** One message in the test. The code makes these from the page's own steps, so no step can be skipped. */
type Turn = { step: number; new_chat: boolean; send: string; fill: Record<string, string> };
/** For a CLAUDE.md file: one small job, one correction, then the same kind of job in a new chat. */
type Learn = { fill: Record<string, string>; task: string; fix: string; again: string };
type Test = { source: string; values: Record<string, string>; turns: Turn[]; planted: string[]; naive: string; learn?: Learn };
const isRules = (p: Page) => p.skill?.path === "CLAUDE.md";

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
  const steps: Step[] = (Array.isArray(p.steps) ? p.steps : []).map((s: any) => ({ title: str(s?.title).replace(/^\d+[.):]\s*/, ""), how: str(s?.how), text: str(s?.text), new_chat: s?.new_chat === true })).filter((s: Step) => s.text);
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
      ...(t.learn && typeof t.learn === "object" ? { learn: { fill: Object.fromEntries(Object.entries(t.learn.fill && typeof t.learn.fill === "object" ? t.learn.fill : {}).map(([a, b]) => [a, str(b)])), task: str(t.learn.task), fix: str(t.learn.fix), again: str(t.learn.again) } } : {}),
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
  if (isRules(page)) {
    const l = test.learn, open = [...new Set(page.skill!.text.match(/\[[^\]\n]+\]/g) ?? [])];
    if (!l?.task || !l.fix || !l.again) out.push("learn needs task, fix and again.");
    else for (const b of open) if (!l.fill[b]) out.push(`learn.fill has no answer for ${b}.`);
    if (page.steps.length !== 1 || !page.steps[0].text.includes(page.skill!.text.trim())) out.push("A CLAUDE.md page has one step, and its text holds the whole file exactly as in skill.");
    return [...new Set(out)];
  }
  page.steps.forEach((s, k) => { for (const b of s.text.match(/\[paste[^\]\n]*\]/gi) ?? []) if (!test.turns.find((t) => t.step === k)?.fill[b]) out.push(`The test doesn't fill ${b} in step ${k + 1}.`); });
  if (!test.naive) out.push("There is no plain version to compare with.");
  void word;
  return [...new Set(out)];
}

type Run = { outputs: string[]; sent: string[]; naive: string; news: boolean[]; problems?: string[] };

/** Tries a CLAUDE.md the way Claude Code uses it: read at every start, and Claude can change it. The model
 *  is told it's Claude Code and hands back file changes in a tag, which are really applied before the next chat. */
export const applyWrite = (answer: string, file: string) => { const m = [...answer.matchAll(/<write>\n?([\s\S]*?)<\/write>/g)].at(-1); return m ? `${m[1].trim()}\n` : file; };
async function tryRules(spend: Spend, model: string, page: Page, learn: Learn, pageText: string): Promise<Run> {
  let file = "";
  const sys = () => `You are Claude Code, working in a founder's folder. ${file ? `You read CLAUDE.md when you start. This is what it says now:\n<file>\n${file}</file>` : "There is no CLAUDE.md yet."}\nYou can create or change CLAUDE.md. To do it, put the whole new file between <write> and </write> in your answer. Only do that when the founder or the file asks for it. Answer the founder in plain text.`;
  const put = (t: string) => t.replace(/\{\{PAGE\}\}/g, () => pageText);
  const sent: string[] = [], outputs: string[] = [], ask = async (msg: string, chatSoFar = "") => {
    const a = (await chat(spend, model, sys(), chatSoFar ? `The chat so far:\n${chatSoFar}\n\nTheir new message:\n${msg}` : msg, { maxTokens: 6000, label: "giveaway try" })).trim();
    sent.push(msg); outputs.push(a); return a;
  };
  const problems: string[] = [], tidy = (a: string, what: string) => `${a.replace(/<write>[\s\S]*?<\/write>/g, "").trim()}\n\n[${what}]`;
  // Setting it up: the page's own words, then the founder's answers.
  const paste = page.steps[0].text;
  const asked = await ask(paste);
  file = applyWrite(asked, file);
  const answers = Object.entries(learn.fill).map(([blank, v]) => `${blank}: ${v}`).join("\n");
  if (answers) file = applyWrite(await ask(answers, `[founder] ${paste}\n[you] ${asked}`), file);
  if (!file) return { sent, outputs, naive: "", news: sent.map((_, k) => k === 0), problems: ["Pasting the step didn't save a CLAUDE.md."] };
  const gaps = Object.keys(learn.fill).filter((b) => file.includes(b));
  if (gaps.length) problems.push(`The saved file still has blanks: ${gaps.join(", ")}`);
  const start = file, setup = sent.length;
  outputs[setup - 1] = tidy(outputs[setup - 1], `CLAUDE.md was saved. It says:\n${file}`);
  const first = await ask(put(learn.task));
  const fixed = await ask(learn.fix, `[founder] ${put(learn.task)}\n[you] ${first}`);
  file = applyWrite(fixed, file);
  const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter((l) => l && l !== "-");
  const added = lines(file).filter((l) => !lines(start).includes(l));
  if (!added.length) problems.push("After the correction, Claude didn't add a rule to CLAUDE.md. Make that line in the file clearer.");
  if (lines(start).some((l) => !lines(file).includes(l))) problems.push("While adding the rule, Claude changed or lost other lines in CLAUDE.md. Tell it to only add a line.");
  outputs[setup + 1] = tidy(fixed, `New lines in CLAUDE.md: ${added.join(" / ") || "none"}`);
  await ask(put(learn.again));
  const naive = await chat(spend, model, "You are Claude Code, working in a founder's folder. There is no CLAUDE.md.", put(learn.again), { maxTokens: 3000, label: "giveaway plain version" });
  return { sent, outputs, naive: naive.trim(), news: sent.map((_, k) => k === 0 || k === setup || k === setup + 2), problems };
}

/** The public page as the rough list a person would paste, for files that sort or plan someone's own work. */
async function asList(spend: Spend, model: string, pageText: string): Promise<string> {
  return (await chat(spend, model, "You turn a public page into the rough list its owner would type. Only use what the page says.", `${pageText}\n\nWrite 10 to 14 short lines: the real things this person or team does, the way they'd jot down last week. No headings, no intro, nothing that isn't on the page.`, { maxTokens: 1500, label: "giveaway list" })).trim();
}
/** Plays the founder when Claude asks things back. It answers what was really asked. */
async function standIn(spend: Spend, model: string, history: string, world: string): Promise<string> {
  return (await chat(spend, model, "You play a busy founder in a test chat with Claude. You only write the founder's next message.", `Your work, for reference:\n${world.slice(0, 5000)}\n\nThe chat so far:\n${history}\n\nReply to what Claude just asked: one to three plain sentences, with concrete everyday details that fit your work (which tool, where, what it looks like). After about five answers, say that's everything and ask for the result. If Claude has already given the finished result, reply with only: DONE`, { maxTokens: 500, label: "giveaway founder" })).trim();
}
async function tryIt(spend: Spend, model: string, page: Page, test: Test, pageText: string): Promise<Run> {
  const src = SOURCES[test.source];
  const step = (k: number) => page.steps[k]?.text.replace(/\[\[(\w+)\]\]/g, (_, key) => str(test.values[key]) || page.fields.find((f) => f.key === key)?.placeholder || key) ?? "";
  const outputs: string[] = [], sent: string[] = [], news: boolean[] = [];
  const rough = JSON.stringify(test).includes("{{LIST}}") ? await asList(spend, model, pageText) : "";
  // The step goes in exactly as it's on the page. Only its blanks are filled, the way a person would.
  const put = (t: string) => t.replace(/\{\{PAGE\}\}/g, () => `(${src.url})\n${pageText}`).replace(/\{\{LIST\}\}/g, () => rough).replace(/\{\{OUT(\d)\}\}/g, (_, n) => answers[Number(n) - 1] ?? "");
  const answers: string[] = [];   // the last answer in each step
  let history = "";
  const ask = async (msg: string, at: number, fresh: boolean) => {
    if (fresh) history = "";
    sent.push(msg); news.push(fresh);
    const a = (await chat(spend, model, "You are Claude in a normal chat with a founder. Answer their last message.", history ? `The chat so far:\n${history}\n\nTheir new message:\n${msg}` : msg, { maxTokens: 5000, label: "giveaway try" })).trim();
    outputs.push(a); answers[at] = a;
    history += `\n[founder] ${msg}\n[you] ${a}\n`;
  };
  for (const t of test.turns) {
    if (t.send === "{{TALK}}") {
      for (let k = 0; k < 8; k++) {
        const say = await standIn(spend, model, history.split(pageText).join("[the page]"), rough || pageText);
        if (/^\W*done\W*$/i.test(say)) break;
        await ask(say, t.step, false);
      }
      continue;
    }
    let own = step(t.step);
    for (const [blank, v] of Object.entries(t.fill)) own = own.split(blank).join(put(v));
    await ask(t.send.split("{{STEP}}").map(put).join(own), t.step, t.new_chat);
  }
  const naive = await chat(spend, model, "You are Claude in a normal chat with a founder.", put(test.naive), { maxTokens: 3000, label: "giveaway plain version" });
  return { outputs, sent, naive: naive.trim(), news };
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
If the promised file is a CLAUDE.md: "skill" is that file with path "CLAUDE.md", and the page has exactly one step: how says to open Claude Code in their folder, paste this, and answer what it asks. Its text starts with this line: "Save the text below as CLAUDE.md in this folder. Ask me for anything in [brackets] first." After a blank line comes the whole file, exactly as in "skill". Keep "after" to two short sentences. Point to claude.com/claude-code in "after" for people who don't have it yet.
If the promised file is a guide or a list of levels, the page IS the guide: one step per part, how says what that part looks like and the one move, and text is the thing to paste for it. Never give one prompt that asks Claude to write the guide.
Use the fewest steps that work. If the file is one thing to paste, it has one step.
Write the page for a stranger: normal capital letters, plain words, no long dashes, no emojis. Never name Unmuted or Abhinav. Don't promise it always works.`;

const JSON_BUILD = `{"page": {"open": {"h1":"","em":"","sub":"","button":""}, "fields": [{"key":"about","lead":"I'm writing about","placeholder":"a company"}], "steps": [{"title":"","how":"","text":"","new_chat":false}], "after":"", "skill": null, "misses":""},
"test": {"source":"company", "values": {"about":"PostHog"}, "steps": [{"step":1,"add":"","fill":{},"replies":[]}, {"step":2,"add":"","fill":{"[paste the facts]":"{{OUT1}}"},"replies":[]}], "planted": [], "naive": "", "learn": null}}`;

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
  "fill": what goes in each [paste ...] blank. {{OUT1}} is Claude's last answer in step 1. {{LIST}} is the page turned into the rough list of last week's work that person would paste: use it where the file wants the reader's own week, tasks or notes.
  "replies": if Claude would then ask the person something, or the file only shows its worth after a correction, the next messages a founder would send. If Claude interviews the person or asks things you can't know now, use ["{{TALK}}"]: a stand-in founder then answers whatever Claude really asks, until it's done. Otherwise [].
- learn: only when "skill" is a CLAUDE.md, otherwise null. It's tried the way Claude Code uses it: the file is read at every start and Claude can change it. fill: a real-looking answer for every [bracket] in the file, the bracket copied exactly. task: one small writing job, about the public page if it helps ({{PAGE}} is its text). fix: one plain correction a founder would type, about how it was written. again: the same kind of job on something else, sent in a brand new chat, without repeating the correction. steps can then be [].
- planted: if the file's job is to catch mistakes, add two false sentences to what gets checked (like "fill": {"[paste the draft]": "{{OUT2}} They have 9,000 employees."}) and list both sentences here exactly. Otherwise [].
- naive: what someone would type without your file for the same job, with {{PAGE}} or {{LIST}} if it needs it. It is the "before".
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
  const problems: string[] = [...(run.problems ?? [])];
  // Mistakes put there on purpose must come back in the answer to the message that held them.
  for (const p of test.planted) {
    const at = run.sent.findIndex((m) => norm(m).includes(norm(p)));
    if (at < 0) { problems.push(`The test never put this mistake in: "${p.slice(0, 120)}"`); continue; }
    const last = norm(run.outputs[at] ?? "");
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

The founder in this test is a stand-in: details in their messages about how they work are true for this test.

THE REAL PUBLIC PAGE IT WAS TRIED ON (${SOURCES[test.source].url}):
${pageText}

WHAT WAS SENT AND WHAT CAME BACK:
${run.sent.map((s, k) => `--- message ${k + 1}${run.news[k] ? " (new chat)" : ""}\n${s.split(pageText).join("[the page text above]").slice(0, 12000)}\n--- answer ${k + 1}\n${run.outputs[k].slice(0, 9000)}`).join("\n")}

WITHOUT THE FILE, someone typed a plain request and got:
${run.naive.slice(0, 2500)}
${test.planted.length ? `\nMistakes put in on purpose: ${test.planted.join(" | ")}\n` : ""}
${isRules(page) ? `
This file is for Claude Code. It was tried like this: the page's step was pasted, the founder answered, and Claude saved the file. In a new chat Claude got a job, then a correction, and could change the file. Then another new chat started with the changed file and got a similar job. The last answer should keep to the correction without being told again. Lines in [square brackets] at the end of an answer say what really changed in the file.` : ""}
Answer each with yes or no and one short reason:
- works: did the whole thing do its job the first time? A small slip in an early step is fine if a later step catches it. Lines that are fine showing up in a list of problems is not fine.
- true: in the file's FINAL answer, is every claim about the company or page supported by the page? Ignore the plain request, planted mistakes, and mistakes an earlier answer made that the final answer catches.
- quick: could a founder who isn't technical follow the page in ten minutes? They already have whatever the caption says to open (the Claude app, or Claude Code). For a guide in parts, judge only the first part: the rest is for later days.
- match: does the page give what the caption promises? The page itself is the file. "A page per part" can be one step per part.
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

const wordOf = (it: any): string | undefined => it?.caption?.match(/comment\s+["“']([^"”']{1,20})["”']/i)?.[1]?.trim();

/** Puts in the file that already passed its test for one of Abhinav's finished scripts. Free. Still needs a yes. */
export async function useTested(day: string, slot: string): Promise<boolean> {
  const it = ((await selectRows("loop_items", `select=id,week,caption,giveaway,origin,format&day=eq.${day}&slot=eq.${slot}`)) as any[])[0];
  const word = wordOf(it), f = word ? (TESTED as Record<string, any>)[word.toLowerCase()] : null;
  if (!f || it.origin !== "finished" || it.format !== "tutorial" || f.promise !== (it.giveaway ?? "")) return false;
  if (((await selectRows("loop_giveaways", `select=id&item_id=eq.${it.id}`)) as any[]).length) return false;
  await insertRows("loop_giveaways", { week: it.week, item_id: it.id, word, slug: await freeSlug(word!, it.id), promise: f.promise, page: f.page, tests: f.tests, status: "ready", reason: null });
  return true;
}

/** Makes (or makes again) the file for one tutorial. */
export async function makeGiveaway(itemId: string, note: string | null = null): Promise<{ status: string; reason?: string; cost: number; rounds: number }> {
  const it = ((await selectRows("loop_items", `select=*&id=eq.${itemId}`)) as any[])[0];
  const word = wordOf(it);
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
      const run = isRules(page) ? await tryRules(spend, write, page, test.learn!, pages[test.source]) : await tryIt(spend, write, page, test, pages[test.source]);
      const c = await check(spend, judge, it, page, test, run, pages[test.source]);
      page.example = { source: SOURCES[test.source].name, url: SOURCES[test.source].url, before: c.before, after: c.after, ...(test.planted.some((x) => norm(c.after).includes(norm(x).split(" ").slice(0, 4).join(" "))) ? { note: "We added false lines to the draft on purpose, to see if it would catch them." } : {}) };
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
