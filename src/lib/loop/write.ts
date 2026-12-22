// Writes one week of the Unmuted Loop: 28 X posts, 4 LinkedIn posts, 3 Instagram scripts.
// It only ever fills empty slots, so nothing Abhinav approved, edited or is reading gets replaced.
// Everything it saves is a draft. This file can't approve and can't post.
import { randomUUID } from "node:crypto";
import { checkWords, FACTS, storiesIn, weekSlots, type LoopItem, type Slot, type Words } from "../../../web/lib/loop-rules";
import { chatJson } from "../llm";
import { Spend, SpendCapReached } from "../spend";
import { getSettings, insertRows, selectRows, updateRows } from "../supabase";
import { carouselWeek, LIB, PLAN, script, type Script } from "./plan";
import { useTested } from "./giveaway";
import { ADVICE_EXAMPLES, FACT_LIST, LI_EXAMPLES, SCRIPT_EXAMPLES, VOICE, X_EXAMPLES } from "./voice";

type Draft = Words & { topic: string | null; note: string | null; facts: string[] };
type Models = { write: string; judge: string };
const STALE_MIN = 30;   // a run that stopped halfway frees the week again after this

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
export const tidy = (d: any, s: Pick<Slot, "platform" | "format">): Draft => ({
  platform: s.platform, format: s.format, topic: str(d?.topic) || null, title: str(d?.title) || null,
  body: str(d?.body), caption: s.platform === "instagram" ? str(d?.caption) || null : null, graphics: list(d?.graphics), screens: list(d?.screens),
  picture: s.format === "small" ? null : str(d?.picture) || null, giveaway: s.format === "tutorial" ? str(d?.giveaway) || null : null, note: /\?$/.test(str(d?.note)) || d?.origin === "finished" ? str(d?.note) || null : null, facts: list(d?.facts),
});
/** Abhinav's own finished pieces keep their notes: those are the truth warnings. */
const own = <T extends object>(x: T) => ({ ...x, origin: "finished" });

const SHAPE: Record<string, string> = {
  big: `BIG X POST: one whole thing they can use: a full prompt they can paste (in "double quotes"), or a real story from the facts with the fix. 60 to 220 words, short lines, a blank line between thoughts. "picture": one plain sentence on what to screenshot or film. A real screen, never a designed graphic.`,
  small: `SMALL X POST: 12 to 55 words. One prompt, one fix or one real number, whole. Not an opinion. A question is fine once in a while if answering it helps them.`,
  article: `X ARTICLE: 700 to 1,100 words. The long version of one thing: the problem, every step, every prompt whole in "double quotes", what broke, and what it still misses. "title": under 70 letters, plain. Short paragraphs, a small lowercase heading on its own line every few paragraphs. "picture": one plain sentence on what to screenshot for the top.`,
  linkedin: `LINKEDIN POST: 120 to 260 words. Give the whole thing in the post: never "comment X", never "link below". Capital letters are fine or not, like the examples. "picture": one plain sentence on what to screenshot. A real screen, not a staged photo.`,
  tutorial: `INSTAGRAM TUTORIAL, 40 to 60 seconds spoken (130 to 190 words). Talking to one friend, not a lesson and not a list being read out. Enough context in the first two lines that a stranger gets it. One bit that surprises. One thing to paste or do right now. Then the last line: comment "word" and i'll send you ...
"title": 3 to 6 words on screen. "caption": gives the useful bit whole, and its last line is the only place with comment "word". "graphics": the few words for each graphic, 4 to 6, never "comment". "screens": 3 or 4 screens to record. "giveaway": the exact file the caption promises, which must be a prompt, a skill file or a short guide.
Never mention Unmuted.`,
  advice: `INSTAGRAM ADVICE, face only, one shot, 45 to 65 seconds (150 to 210 words). One opinion about work, picking, checking or handing things over, and one thing to do today. "title": 2 to 7 words. "caption": 2 to 4 short lines. "graphics": 1 or 2. "screens": empty. No "comment word" anywhere. Never mention Unmuted.`,
};
const shapeOf = (s: Pick<Slot, "platform" | "format">) => SHAPE[s.platform === "linkedin" ? "linkedin" : s.format];
const JSON_ITEM = `{"n": number, "topic": "3 to 8 words", "title": "", "body": "", "caption": "", "graphics": [], "screens": [], "picture": "", "giveaway": "", "facts": ["f1"], "note": "empty, or one short question about something only Abhinav can confirm. Never describe your edits"}`;

type Idea = { idea: string; job: string; story: string | null };
/** Plans the whole week's ideas in one go, so no two posts say the same thing. */
async function planIdeas(spend: Spend, m: Models, count: number, stories: string[], avoid: string[], theme: string): Promise<Idea[]> {
  const can = FACTS.filter((f) => stories.includes(f.id));
  const r = await chatJson(spend, m.write, VOICE, `Plan ${count} different ideas for this week's posts. Don't write the posts.
Each idea is one usable thing: a prompt, a fix, or a real story with its fix. No two may give the same help. "ask me questions first", "list your assumptions" and "say when you don't know" are the easy ones: at most one of each.
Spread them over real founder jobs: sales calls, cold outreach, hiring, a job post, investor updates, pricing, support replies, contracts, customer interviews, product specs, bug reports, landing pages, competitor checks, planning, meetings, handing work over, money and invoices, docs, saying no, reading long things.
At least a third must be about getting Claude itself set up better: projects, CLAUDE.md, skills, new chats, examples, checking.
${can.length ? `These true stories may each be used once, at most ${Math.min(can.length, 5)} in total. A story needs something to copy with it: ${can.map((f) => `${f.id}: ${f.text}`).join(" | ")}` : "Use none of the true stories this week."}
This week's videos are: ${theme || "not decided"}. At most three ideas may support them.
Already used, so not again:
${avoid.map((a) => `- ${a}`).join("\n")}
Put the biggest, most useful ideas first: those become the long posts.
JSON only: {"ideas": [{"idea": "one sentence saying exactly what they get", "job": "two words", "story": "f1 or null"}]}`, { maxTokens: 9000, label: "loop plan" });
  const seen = new Set<string>();
  return (Array.isArray(r.ideas) ? r.ideas : []).map((x: any) => ({ idea: str(x?.idea), job: str(x?.job), story: stories.includes(str(x?.story)) ? str(x.story) : null }))
    .filter((x: Idea) => x.idea && !(x.story && seen.has(x.story)) && (x.story ? seen.add(x.story) : true));
}

/** Posts that give the same help as an earlier one this week. */
async function repeats(spend: Spend, m: Models, texts: string[]): Promise<{ n: number; same: string }[]> {
  const r = await chatJson(spend, m.judge, "You look for repeats. You only list them.", `These all go out in the same week, on the same account:
${texts.map((t, k) => `#${k + 1}\n${t.slice(0, 700)}`).join("\n---\n")}

Which ones would make a follower think "they already posted this"? That means the same prompt idea or the same story, even in other words. The same tool or a similar shape is fine.
JSON only: {"repeats": [{"n": the later one, "of": the earlier one, "same": "what's the same, a few words"}]}`, { maxTokens: 4000, label: "loop repeats" });
  return (Array.isArray(r.repeats) ? r.repeats : []).map((x: any) => ({ n: Math.max(Number(x?.n), Number(x?.of)) - 1, same: str(x?.same) })).filter((x: any) => x.n > 0 && x.n < texts.length);
}

async function writeSome(spend: Spend, m: Models, slots: Slot[], brief: string, avoid: string[], examples: string, ideas?: Idea[]): Promise<Draft[]> {
  const kinds = [...new Set(slots.map(shapeOf))].join("\n\n");
  const r = await chatJson(spend, m.write, VOICE, `${kinds}

These are finished ones. Copy how they are built. Never reuse their words or their topics.
${examples}

${brief}

Already used or planned, so don't do these again:
${avoid.map((a) => `- ${a}`).join("\n") || "- nothing yet"}

Write these ${slots.length}:
${slots.map((s, k) => `${k + 1}. ${s.platform} ${s.format}${ideas?.[k] ? `: ${ideas[k].idea} ${ideas[k].story ? `(use story ${ideas[k].story})` : "(tell no true story)"}` : ""}`).join("\n")}
Every one needs a different idea. Vary how they open: at most one in three may start with "paste". Others can start with the problem, the moment it happens, or what they get.
JSON only: {"items": [${JSON_ITEM}]}`, { maxTokens: 14000, label: "loop write" });
  const items = Array.isArray(r.items) ? r.items : [];
  return slots.map((s, k) => tidy(items.find((x: any) => Number(x?.n) === k + 1) ?? items[k], s));
}

/** A second model that only looks for problems. It never writes. Returns problems by number. */
async function judge(spend: Spend, m: Models, items: Draft[]): Promise<Map<number, string[]>> {
  if (!items.length) return new Map();
  const r = await chatJson(spend, m.judge, "You check drafts. You didn't write them. You only list problems and never rewrite.", `FACTS (the only things that really happened):
${FACT_LIST}

DRAFTS:
${items.map((d, k) => `#${k + 1} (${d.platform} ${d.format})\n${[d.title, d.body, d.caption, ...d.graphics].filter(Boolean).join("\n")}`).join("\n\n---\n\n")}

For each draft list a problem only when you can quote the words:
1. It says a specific thing happened to someone, or gives a number or measured result, that the facts don't prove. Not a problem: advice, prompts, questions, opinions about how work goes, or saying what a prompt is for. A [bracket] waiting for a real detail is fine. Also a problem: calling a prompt, file or list "ours", "mine" or "the exact one i use" when the facts don't give those words.
2. It gives nothing usable: no prompt, number, fix or clear thing to do.
3. It says Claude can do something it can't.
4. It is about Abhinav's revenue, a client, filming or making social media content, or being against ai.
JSON only: {"problems": [{"n": 1, "quote": "...", "why": "short"}]}. No problems: {"problems": []}`, { maxTokens: 5000, label: "loop check" });
  const out = new Map<number, string[]>();
  for (const p of Array.isArray(r.problems) ? r.problems : []) {
    const k = Number(p?.n) - 1;
    if (!items[k] || !str(p.why)) continue;
    out.set(k, [...(out.get(k) ?? []), `"${str(p.quote).slice(0, 140)}": ${str(p.why).slice(0, 200)}`]);
  }
  return out;
}

const codeProblems = (d: Draft) => { const c = checkWords(d); return [...c.mustFix.filter((p) => !p.startsWith("Fill in")), ...c.look]; };

async function rewrite(spend: Spend, m: Models, d: Draft, ask: string, keepTopic = true): Promise<Draft> {
  const r = await chatJson(spend, m.write, VOICE, `${shapeOf(d)}

Here is a draft:
${JSON.stringify({ title: d.title, body: d.body, caption: d.caption, graphics: d.graphics, screens: d.screens, picture: d.picture, giveaway: d.giveaway }, null, 1)}

${ask}
Change only what that needs${keepTopic ? " and keep the same idea" : ""}. Keep everything else word for word.
JSON only: ${JSON_ITEM}`, { maxTokens: 6000, label: "loop rewrite" });
  const n = tidy(r.items?.[0] ?? r, d);
  return { ...n, topic: n.topic ?? d.topic, note: d.note };   // a rewrite explaining itself is no use to Abhinav
}

/** Checks, repairs up to twice, and says in the note what still isn't right. */
async function checkAndRepair(spend: Spend, m: Models, items: Draft[]): Promise<Draft[]> {
  let out = [...items];
  for (let round = 0; round < 3; round++) {
    const seen = await judge(spend, m, out);
    const bad = out.map((d, k) => ({ k, why: [...codeProblems(d), ...(seen.get(k) ?? [])] })).filter((b) => b.why.length);
    if (!bad.length) return out;
    if (round === 2) {
      for (const b of bad) out[b.k] = { ...out[b.k], note: [out[b.k].note, `The checker still isn't sure about: ${b.why.slice(0, 3).join(" ")}`].filter(Boolean).join(" ") };
      return out;
    }
    const fixed = await Promise.all(bad.map((b) => rewrite(spend, m, out[b.k], `A checker found these problems. Fix every one:\n${b.why.map((w) => `- ${w}`).join("\n")}`).catch((e) => {
      if (e instanceof SpendCapReached) throw e;
      return out[b.k];
    })));
    out = [...out];
    bad.forEach((b, i) => { if (fixed[i].body) out[b.k] = fixed[i]; });
  }
  return out;
}

/** A finished script keeps every spoken word. Only its missing caption, graphics and screens are written. */
async function finishScript(spend: Spend, m: Models, s: Script): Promise<Draft> {
  const base = tidy(s, { platform: "instagram", format: s.format });
  if (base.caption) return base;
  const word = s.body.match(/comment "([^"]+)"/i)?.[1];
  const r = await chatJson(spend, m.write, VOICE, `${SHAPE[s.format]}

This script is finished and approved. Don't touch it:
TITLE: ${s.title}
${s.body}

Write what's missing around it: caption, graphics, screens${s.format === "tutorial" ? `, giveaway. The word is "${word}" and the promise must be exactly what the script promises` : ""}.
JSON only: {"caption": "", "graphics": [], "screens": [], "giveaway": ""}`, { maxTokens: 4000, label: "loop finish script" });
  const add = tidy({ ...r, note: null, title: s.title, body: s.body }, base);
  const [done] = await checkAndRepair(spend, m, [add]);
  return { ...done, title: s.title, body: s.body, topic: s.title, facts: [], note: [s.note, "The caption and graphics are new, so read those closely."].filter(Boolean).join(" ") };
}

async function save(week: string, slot: Slot, d: Draft, origin: "writer" | "finished") {
  const { platform: _p, format: _f, ...words } = d;
  // The unique (day, slot) key means a second run can never replace what's there.
  await insertRows("loop_items", { week, ...slot, ...words, origin }).catch((e) => { if (!/duplicate|23505/.test(String(e))) throw e; });
}

export async function writeWeek(week: string): Promise<{ week: string; written: number; finished: number; cost: number; message: string }> {
  const slots = weekSlots(week);
  const now = () => new Date().toISOString();
  if (!((await selectRows("loop_weeks", `select=week&week=eq.${week}`)) as any[]).length) await insertRows("loop_weeks", { week }).catch(() => undefined);
  // One writer at a time. A run that died frees itself after half an hour.
  const claim = { status: "writing", message: "Starting", started_at: now(), updated_at: now() };
  const got = (await updateRows("loop_weeks", `week=eq.${week}&status=neq.writing`, claim)).length
    || (await updateRows("loop_weeks", `week=eq.${week}&started_at=lt.${new Date(Date.now() - STALE_MIN * 60_000).toISOString()}`, claim)).length;
  if (!got) return { week, written: 0, finished: 0, cost: 0, message: "That week is already being written." };
  const say = (message: string) => updateRows("loop_weeks", `week=eq.${week}`, { message, updated_at: now() });

  const s = await getSettings();
  const m: Models = { write: String(s.model_write ?? "anthropic/claude-sonnet-5.5"), judge: String(s.model_judge ?? "anthropic/claude-haiku-5.5") };
  const spend = new Spend(randomUUID(), null, Number(s.loop_week_cap_usd ?? 2));
  let written = 0, finished = 0, problem = "";
  try {
    const have = new Set(((await selectRows("loop_items", `select=day,slot&week=eq.${week}`)) as any[]).map((i) => `${i.day} ${i.slot}`));
    const open = slots.filter((x) => !have.has(`${x.day} ${x.slot}`));
    const plan = PLAN[week];

    // 1. Finished posts first: they're free.
    const xDays = [...new Set(slots.map((x) => x.day))];
    const rest: Slot[] = [];
    for (const x of open) {
      const ready = x.platform === "x" ? plan?.x?.[xDays.indexOf(x.day)]?.[Number(x.slot.slice(1)) - 1]
        : x.platform === "linkedin" ? plan?.linkedin?.[slots.filter((y) => y.platform === "linkedin").findIndex((y) => y.day === x.day)] : undefined;
      if (ready) { await save(week, x, tidy(own(ready), x), "finished"); finished++; } else rest.push(x);
    }

    // 2. The three scripts, because the posts support them.
    const igSlots = slots.filter((x) => x.platform === "instagram");
    const old = (await selectRows("loop_items", "select=topic,title,platform&order=slot_at.desc&limit=200")) as any[];
    const avoid = [...new Set([...LIB.x.flat().map((p) => p.topic ?? p.body.split("\n")[0]), ...LIB.linkedin.map((p) => p.topic ?? ""), ...LIB.scripts.map((p) => p.title),
      ...old.map((o) => o.topic ?? o.title ?? "")].filter(Boolean))];
    const ig = rest.filter((x) => x.platform === "instagram");
    for (const x of ig) {
      const at = igSlots.findIndex((y) => y.day === x.day);
      const key = plan ? plan.scripts[at] : undefined;
      if (at === 1 && carouselWeek(week)) {
        await save(week, x, { ...tidy({}, x), topic: "carousel", title: null, note: "This week's second tutorial is a carousel, and the writer doesn't make those. Write it here, or leave it." }, "writer");
        continue;
      }
      await say(`Writing the scripts (${ig.indexOf(x) + 1} of ${ig.length})`);
      if (key) {
        const f = script(key); const free = !!f.caption;
        await save(week, x, free ? { ...tidy(own(f), x), topic: f.title } : await finishScript(spend, m, f), "finished");
        if (x.format === "tutorial") await useTested(x.day, x.slot);
        if (free) finished++; else written++;
      } else {
        const [d] = await checkAndRepair(spend, m, await writeSome(spend, m, [x], "It must be about a real system from the facts, or a job a founder does every week.", avoid, x.format === "advice" ? ADVICE_EXAMPLES : SCRIPT_EXAMPLES));
        await save(week, x, d, "writer"); avoid.push(d.topic ?? d.title ?? ""); written++;
      }
    }
    for (const x of rest.filter((y) => y.format === "article")) {
      await say("Writing the Article");
      const big = (await selectRows("loop_items", `select=body&format=eq.big&day=lt.${week}&status=eq.approved&order=slot_at.desc&limit=14`)) as any[];
      const about = week === "2027-01-18" ? "The Article is: how i got claude to check its own work. Use f2, f3 and f4." : `Write the long version of the most useful one of these posts:\n${big.map((b) => b.body.slice(0, 500)).join("\n---\n") || "none yet: pick a real system from the facts"}`;
      const [d] = await checkAndRepair(spend, m, await writeSome(spend, m, [x], about, [], X_EXAMPLES));
      if (d.body) { await save(week, x, d, "writer"); written++; }
    }
    const theme = ((await selectRows("loop_items", `select=title,body&week=eq.${week}&platform=eq.instagram`)) as any[]).map((i) => i.title).filter(Boolean).join(", ");
    const brief = `This week's videos are: ${theme}. A few posts can support them from another side. Don't retell them.`;

    // 3. One plan for every post, then LinkedIn, then X in small groups so one bad answer can't sink the week.
    const posts = [...rest.filter((x) => x.platform === "linkedin"), ...rest.filter((x) => x.platform === "x" && x.format === "big"), ...rest.filter((x) => x.platform === "x" && x.format === "small")];
    if (posts.length) {
      await say("Planning the week's ideas");
      // A story told this week or last week rests.
      const near = (await selectRows("loop_items", `select=body&week=gte.${new Date(Date.parse(week) - 7 * 86400_000).toISOString().slice(0, 10)}&week=lte.${week}&platform=neq.instagram`)) as any[];
      const told = new Set(near.flatMap((n) => storiesIn(n.body)));
      const free = ["f1", "f3", "f4", "f5", "f6", "f7", "f8", "f10"].filter((f) => !told.has(f));
      const ideas = await planIdeas(spend, m, posts.length + 6, free, avoid, theme);
      if (ideas.length < posts.length) throw new Error("the plan came back too short");
      const spare = ideas.slice(posts.length).filter((x) => !x.story);
      const drafts: Draft[] = [];
      for (let k = 0; k < posts.length; ) {
        const same = posts.slice(k, k + 8).filter((x) => x.platform === posts[k].platform), names = same[0].platform === "x" ? "X posts" : "LinkedIn posts";
        await say(`Writing the ${names} (${k + 1} to ${k + same.length} of ${posts.length})`);
        const some = await writeSome(spend, m, same, brief, [], same[0].platform === "x" ? X_EXAMPLES : LI_EXAMPLES, ideas.slice(k, k + same.length));
        const done = await checkAndRepair(spend, m, some.map((d, n) => ({ ...d, topic: d.topic ?? ideas[k + n].idea })));
        // Saved right away, so a stopped run loses nothing.
        for (let n = 0; n < done.length; n++) if (done[n].body) { await save(week, same[n], done[n], "writer"); written++; }
        drafts.push(...done); k += same.length;
      }
      // 4. Read the whole week for repeats, and write something else in their place.
      await say("Checking the week for repeats");
      const all = (await selectRows("loop_items", `select=id,day,slot,platform,format,body,origin,edited,status,updated_at&week=eq.${week}&platform=neq.instagram&format=neq.article&order=slot_at.asc`)) as any[];
      const seenStory = new Set<string>(), again = new Map<number, string>();
      all.forEach((x, k) => storiesIn(x.body).forEach((f) => { if (f !== "f3") { if (seenStory.has(f)) again.set(k, "the same true story"); seenStory.add(f); } }));
      for (const r of await repeats(spend, m, all.map((x) => x.body))) if (!again.has(r.n)) again.set(r.n, r.same);
      const swap = [...again.keys()].filter((k) => all[k].origin === "writer" && !all[k].edited && all[k].status === "draft").slice(0, spare.length);
      if (swap.length) {
        const slotsAgain = swap.map((k) => slots.find((x) => x.day === all[k].day && x.slot === all[k].slot)!);
        for (const platform of ["linkedin", "x"]) {
          const at = swap.map((_, n) => n).filter((n) => slotsAgain[n].platform === platform);
          if (!at.length) continue;
          const fresh = await checkAndRepair(spend, m, await writeSome(spend, m, at.map((n) => slotsAgain[n]), brief, all.map((x) => x.body.split("\n")[0]), platform === "x" ? X_EXAMPLES : LI_EXAMPLES, at.map((n) => spare[n])));
          for (let q = 0; q < at.length; q++) if (fresh[q].body) {
            const old = all[swap[at[q]]], { platform: _p, format: _f, ...words } = fresh[q];
            await updateRows("loop_items", `id=eq.${old.id}&edited=eq.false&status=eq.draft&updated_at=eq.${encodeURIComponent(old.updated_at)}`, words);
          }
        }
      }
    }
  } catch (e) {
    problem = e instanceof SpendCapReached ? `Stopped at the $${spend.capUsd} limit for one week. What's written is saved.` : `Stopped: ${(e as Error).message.slice(0, 240)}. What's written is saved, so try again.`;
  }
  const before = Number(((await selectRows("loop_weeks", `select=cost_usd&week=eq.${week}`)) as any[])[0]?.cost_usd ?? 0);
  const count = ((await selectRows("loop_items", `select=id&week=eq.${week}`)) as any[]).length;
  const message = problem || (count < slots.length ? `${slots.length - count} came back empty. Press the button again to fill them.` : "");
  await updateRows("loop_weeks", `week=eq.${week}`, { status: problem ? "failed" : "idle", message: message || null, written_at: now(), updated_at: now(), cost_usd: +(before + spend.total).toFixed(4) });
  return { week, written, finished, cost: +spend.total.toFixed(4), message };
}

/** Changes one item the way Abhinav asked. The database takes any earlier yes back. */
export async function rewriteItem(id: string, note: string): Promise<{ ok: boolean; cost: number; error?: string }> {
  const it = ((await selectRows("loop_items", `select=*&id=eq.${id}`)) as any[])[0] as (LoopItem & { post_state: string | null }) | undefined;
  if (!it || it.work !== "rewriting") return { ok: false, cost: 0, error: "nothing to do" };
  const s = await getSettings();
  const m: Models = { write: String(s.model_write ?? "anthropic/claude-sonnet-5.5"), judge: String(s.model_judge ?? "anthropic/claude-haiku-5.5") };
  const spend = new Spend(randomUUID(), null, 0.3);
  try {
    const d: Draft = { ...tidy(it, it), facts: it.facts ?? [], note: null };
    const asked = await rewrite(spend, m, d, `Abhinav read it and asked for this change:\n"""${note.slice(0, 1500)}"""\nAnything Abhinav says about themself or their work in that note is true, so you may use it.`, false);
    if (!asked.body) throw new Error("it came back empty");
    // Judged against the facts plus what Abhinav just said, but never rewritten again: they asked for this wording.
    const seen = (await judge(spend, m, [asked])).get(0) ?? [];
    // Saved only if nobody changed it meanwhile.
    const { platform: _p, format: _f, ...words } = asked;
    const done = await updateRows("loop_items", `id=eq.${id}&updated_at=eq.${encodeURIComponent(it.updated_at)}`, {
      ...words, note: seen.length ? `The checker asks: ${seen.slice(0, 2).join(" ")}` : null, work: null, work_error: null, edited: true });
    if (!done.length) throw new Error("you changed it while this was running, so your version was kept");
    return { ok: true, cost: spend.total };
  } catch (e) {
    const error = (e as Error).message.slice(0, 200);
    await updateRows("loop_items", `id=eq.${id}`, { work: null, work_error: `Didn't change it: ${error}` });
    return { ok: false, cost: spend.total, error };
  }
}
