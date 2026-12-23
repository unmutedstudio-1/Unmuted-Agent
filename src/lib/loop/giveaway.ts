// Writes the file a tutorial promises. One go, then a free look for gaps the code can see (a missing part,
// a blank with no field). Never approves anything: Abhinav reads it and says yes in the app.
import { randomUUID } from "node:crypto";
import { chatJson } from "../llm";
import { Spend, SpendCapReached } from "../spend";
import { getSettings, insertRows, selectRows, updateRows } from "../supabase";
import SAVED from "../../../content/loop/files.json";
import { BASES } from "./bases";
import { VOICE } from "./voice";

export type Step = { title: string; how: string; text: string; new_chat: boolean };
export type Field = { key: string; lead: string; placeholder: string };
export type Page = {
  open: { h1: string; em: string; sub: string; button: string };
  fields: Field[]; steps: Step[]; after: string;
  skill: { path: string; say: string; text: string } | null;
  misses: string;
};
const isRules = (p: Page) => p.skill?.path === "CLAUDE.md";

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "");
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function readPage(r: any): Page {
  const p = r?.page ?? {};
  const steps: Step[] = (Array.isArray(p.steps) ? p.steps : []).map((s: any) => ({ title: str(s?.title).replace(/^\d+[.):]\s*/, ""), how: str(s?.how), text: str(s?.text), new_chat: s?.new_chat === true })).filter((s: Step) => s.text);
  return {
    open: { h1: str(p.open?.h1), em: str(p.open?.em), sub: str(p.open?.sub), button: str(p.open?.button) || "Get the file" },
    fields: (Array.isArray(p.fields) ? p.fields : []).slice(0, 3).map((f: any) => ({ key: str(f?.key).replace(/\W/g, ""), lead: str(f?.lead), placeholder: str(f?.placeholder) })).filter((f: Field) => f.key),
    steps, after: str(p.after),
    skill: p.skill && str(p.skill.text) ? { path: str(p.skill.path), say: str(p.skill.say), text: `${str(p.skill.text)}\n` } : null,
    misses: str(p.misses),
  };
}

/** What the code can check without asking anyone. */
export function pageProblems(page: Page, promise = ""): string[] {
  const out: string[] = [];
  const all = JSON.stringify(page);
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
  const skill = promise.match(/\.claude\/skills\/[a-z0-9-]+\/SKILL\.md/)?.[0];
  if (skill && page.skill?.path !== skill) out.push(`The promised file is ${skill}. "skill" must hold it with exactly that path.`);
  if (skill && !page.steps.some((x) => x.text.includes(skill))) out.push(`The step must save it as ${skill}, not as CLAUDE.md.`);
  if (isRules(page)) {
    if (page.steps.length !== 1 || !page.steps[0].text.includes(page.skill!.text.trim())) out.push("A CLAUDE.md page has one step, and its text holds the whole file exactly as in skill.");
  }
  return [...new Set(out)];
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
- When a later step pastes in an answer, the earlier step must end with: give me only the [thing], no notes before or after it.
- When a step asks for a list of problems, it must say: leave out everything that's fine.
If the promised file is a CLAUDE.md: "skill" is that file with path "CLAUDE.md", and the page has exactly one step: how says to open Claude Code in their folder, paste this, and answer what it asks. Its text starts with this line: "Save the text below as CLAUDE.md in this folder. Ask me for anything in [brackets] first." After a blank line comes the whole file, exactly as in "skill". Keep "after" to two short sentences. Point to claude.com/claude-code in "after" for people who don't have it yet.
If the promised file is a SKILL.md: "skill" is that file with exactly the promised path, and the page has one step: how says to open Claude Code in their folder and paste this. Its text starts with "Save the text below as <that path>. Ask me for anything in [brackets] first.", a blank line, then the whole file. "after" says what to type to use it, and points to claude.com/claude-code for people who don't have it.
If the promised file is a guide or a list of levels, the page IS the guide: one step per part, how says what that part looks like and the one move, and text is the thing to paste for it. Never give one prompt that asks Claude to write the guide.
Use the fewest steps that work. If the file is one thing to paste, it has one step.
Write the page for a stranger: normal capital letters, plain words, no long dashes, no emojis. Never name Unmuted or Abhinav. Don't promise it always works.`;

const JSON_BUILD = `{"page": {"open": {"h1":"","em":"","sub":"","button":""}, "fields": [{"key":"about","lead":"I'm writing about","placeholder":"a company"}], "steps": [{"title":"","how":"","text":"","new_chat":false}], "after":"", "skill": null, "misses":""}}`;

async function build(spend: Spend, model: string, it: any, word: string, base: string | null, last: { page: Page; problems: string[] } | null, note: string | null) {
  return readPage(await chatJson(spend, model, `${VOICE}\n\n---\n\n${BUILD}`, `THE VIDEO
Title: ${it.title}
Spoken: ${it.body}
Caption: ${it.caption ?? ""}
The file it promises: ${it.giveaway ?? ""}
The word: "${word}"

${base ? `${note ? "THE FILE NOW" : "ABHINAV'S OWN STARTING VERSION"}. Keep it as close as you can. Change only what's asked or what the page format needs:\n${base}\n` : ""}
${note ? `ABHINAV ASKED FOR THIS CHANGE:\n${note.slice(0, 1500)}\n` : ""}
${last ? `YOUR LAST VERSION:\n${JSON.stringify(last.page, null, 1)}\nFIX THESE, change nothing else:\n${last.problems.map((p) => `- ${p}`).join("\n")}\n` : ""}
JSON only: ${JSON_BUILD}`, { maxTokens: 12000, label: "giveaway build" }));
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

/** Puts in the saved file for one of Abhinav's finished scripts. Free. Still needs a yes. */
export async function useSaved(day: string, slot: string): Promise<boolean> {
  const it = ((await selectRows("loop_items", `select=id,week,caption,giveaway,origin,format&day=eq.${day}&slot=eq.${slot}`)) as any[])[0];
  const word = wordOf(it), f = word ? (SAVED as Record<string, any>)[word.toLowerCase()] : null;
  if (!f || it.origin !== "finished" || it.format !== "tutorial" || f.promise !== (it.giveaway ?? "")) return false;
  if (((await selectRows("loop_giveaways", `select=id&item_id=eq.${it.id}`)) as any[]).length) return false;
  await insertRows("loop_giveaways", { week: it.week, item_id: it.id, word, slug: await freeSlug(word!, it.id), promise: f.promise, page: f.page, status: "ready", reason: null });
  return true;
}

/** Makes (or makes again) the file for one tutorial. */
export async function makeGiveaway(itemId: string, note: string | null = null): Promise<{ status: string; reason?: string; cost: number }> {
  const it = ((await selectRows("loop_items", `select=*&id=eq.${itemId}`)) as any[])[0];
  const word = wordOf(it);
  if (!it || it.format !== "tutorial" || !word) return { status: "none", reason: "That post doesn't promise a file.", cost: 0 };
  const now = () => new Date().toISOString();
  let row = ((await selectRows("loop_giveaways", `select=*&item_id=eq.${itemId}`)) as any[])[0];
  if (!row) row = (await insertRows("loop_giveaways", { week: it.week, item_id: itemId, word, slug: await freeSlug(word, itemId), promise: it.giveaway ?? "", status: "held", reason: "Starting" }))[0];
  const claim = { status: "making", reason: "Writing it", started_at: now() };
  const got = (await updateRows("loop_giveaways", `id=eq.${row.id}&status=in.(held,ready)`, claim)).length
    || (await updateRows("loop_giveaways", `id=eq.${row.id}&status=eq.making&started_at=lt.${new Date(Date.now() - 30 * 60_000).toISOString()}`, claim)).length;
  if (!got) return { status: row.status, reason: "It's approved or already being made.", cost: 0 };
  const s = await getSettings();
  const write = String(s.model_write ?? "anthropic/claude-sonnet-5.5");
  const spend = new Spend(randomUUID(), null, Number(s.loop_giveaway_cap_usd ?? 0.3));
  const base = note && row.page ? JSON.stringify(row.page, null, 1) : BASES[word.toLowerCase()] ?? null;
  let page: Page | null = null, problems: string[] = [], reason = "";
  try {
    for (let k = 0; k < 3; k++) {
      page = await build(spend, write, it, word, base, page ? { page, problems } : null, note);
      problems = pageProblems(page, it.giveaway ?? "");
      if (!problems.length) break;
    }
    if (problems.length) reason = `It still has a gap. ${problems.slice(0, 3).join(" ")}`;
  } catch (e) {
    reason = e instanceof SpendCapReached ? `Stopped at the $${spend.capUsd} limit.` : `Stopped: ${(e as Error).message.slice(0, 240)}`;
  }
  const status = page && !reason ? "ready" : "held";
  await updateRows("loop_giveaways", `id=eq.${row.id}`, { status, reason: reason || null, ...(page && (!reason || !row.page) ? { page } : {}), tests: [], word, promise: it.giveaway ?? "", cost_usd: +(Number(row.cost_usd ?? 0) + spend.total).toFixed(4) });
  return { status, reason, cost: +spend.total.toFixed(4) };
}
