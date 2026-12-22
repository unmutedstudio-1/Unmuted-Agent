// Writes one week of the Unmuted Loop: 28 X posts, 4 LinkedIn posts, 3 Instagram scripts.
// It only ever fills empty slots, so nothing Abhinav approved, edited or is reading gets replaced.
// Everything it saves is a draft. This file can't approve and can't post.
import { randomUUID } from "node:crypto";
import { checkWords, weekSlots, type LoopItem, type Slot, type Words } from "../../../web/lib/loop-rules";
import { chatJson } from "../llm";
import { Spend, SpendCapReached } from "../spend";
import { getSettings, insertRows, selectRows, updateRows } from "../supabase";
import { carouselWeek, LIB, PLAN, script, type Script } from "./plan";
import { ADVICE_EXAMPLES, FACT_LIST, LI_EXAMPLES, SCRIPT_EXAMPLES, VOICE, X_EXAMPLES } from "./voice";

type Draft = Words & { topic: string | null; note: string | null; facts: string[] };
type Models = { write: string; judge: string };
const STALE_MIN = 30;   // a run that stopped halfway frees the week again after this

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
export const tidy = (d: any, s: Pick<Slot, "platform" | "format">): Draft => ({
  platform: s.platform, format: s.format, topic: str(d?.topic) || null, title: str(d?.title) || null,
  body: str(d?.body), caption: s.platform === "instagram" ? str(d?.caption) || null : null, graphics: list(d?.graphics), screens: list(d?.screens),
  picture: str(d?.picture) || null, giveaway: s.format === "tutorial" ? str(d?.giveaway) || null : null, note: str(d?.note) || null, facts: list(d?.facts),
});

const SHAPE: Record<string, string> = {
  big: `BIG X POST: one whole thing they can use: a full prompt they can paste (in "double quotes"), or a real story from the facts with the fix. 60 to 220 words, short lines, a blank line between thoughts. "picture": one plain sentence on what to screenshot or film. A real screen, never a designed graphic.`,
  small: `SMALL X POST: 12 to 55 words. One prompt, one fix or one real number, whole. Not an opinion. A question is fine once in a while if answering it helps them.`,
  linkedin: `LINKEDIN POST: 120 to 260 words. Give the whole thing in the post: never "comment X", never "link below". Capital letters where normal. "picture": one plain sentence.`,
  tutorial: `INSTAGRAM TUTORIAL, 40 to 60 seconds spoken (130 to 190 words). Talking to one friend, not a lesson and not a list being read out. Enough context in the first two lines that a stranger gets it. One bit that surprises. One thing to paste or do right now. Then the last line: comment "word" and i'll send you ...
"title": 3 to 6 words on screen. "caption": gives the useful bit whole, and its last line is the only place with comment "word". "graphics": the few words for each graphic, 4 to 6, never "comment". "screens": 3 or 4 screens to record. "giveaway": the exact file the caption promises, which must be a prompt, a skill file or a short guide.
Never mention Unmuted.`,
  advice: `INSTAGRAM ADVICE, face only, one shot, 45 to 65 seconds (150 to 210 words). One opinion about work, picking, checking or handing things over, and one thing to do today. "title": 2 to 7 words. "caption": 2 to 4 short lines. "graphics": 1 or 2. "screens": empty. No "comment word" anywhere. Never mention Unmuted.`,
};
const shapeOf = (s: Pick<Slot, "platform" | "format">) => SHAPE[s.platform === "linkedin" ? "linkedin" : s.format];
const JSON_ITEM = `{"n": number, "topic": "3 to 8 words", "title": "", "body": "", "caption": "", "graphics": [], "screens": [], "picture": "", "giveaway": "", "facts": ["f1"], "note": "what Abhinav should check, or empty"}`;

async function writeSome(spend: Spend, m: Models, slots: Slot[], brief: string, avoid: string[], examples: string): Promise<Draft[]> {
  const kinds = [...new Set(slots.map(shapeOf))].join("\n\n");
  const r = await chatJson(spend, m.write, VOICE, `${kinds}

These are finished ones. Copy how they are built. Never reuse their words or their topics.
${examples}

${brief}

Already used or planned, so don't do these again:
${avoid.map((a) => `- ${a}`).join("\n") || "- nothing yet"}

Write these ${slots.length}:
${slots.map((s, k) => `${k + 1}. ${s.platform} ${s.format} for ${s.day}`).join("\n")}
Every one needs a different idea. Use a fact in at most a third of them: the rest are things to paste or do.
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
1. It says something happened, or gives a number or result, that the facts don't prove. Advice, prompts, questions, and things everyone knows about work are fine. A [bracket] waiting for a real detail is fine.
2. It gives nothing usable: no prompt, number, fix or clear thing to do.
3. It says Claude can do something it can't.
4. It is about: building in public, revenue, a client, making or recording content, or being against ai.
5. Two drafts give the same advice: report the later one.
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
  return { ...n, topic: n.topic ?? d.topic, note: n.note ?? d.note };
}

/** Checks, repairs up to twice, and says in the note what still isn't right. */
async function checkAndRepair(spend: Spend, m: Models, items: Draft[]): Promise<Draft[]> {
  let out = [...items];
  for (let round = 0; round < 3; round++) {
    const seen = await judge(spend, m, out);
    const bad = out.map((d, k) => ({ k, why: [...codeProblems(d), ...(seen.get(k) ?? [])] })).filter((b) => b.why.length);
    if (!bad.length) return out;
    if (round === 2) {
      for (const b of bad) out[b.k] = { ...out[b.k], note: [out[b.k].note, `Still flagged after two fixes: ${b.why.slice(0, 3).join(" ")}`].filter(Boolean).join(" ") };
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
  const add = tidy({ ...r, title: s.title, body: s.body }, base);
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
      if (ready) { await save(week, x, tidy(ready, x), "finished"); finished++; } else rest.push(x);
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
        await save(week, x, free ? { ...tidy(f, x), topic: f.title } : await finishScript(spend, m, f), "finished");
        if (free) finished++; else written++;
      } else {
        const [d] = await checkAndRepair(spend, m, await writeSome(spend, m, [x], "It must be about a real system from the facts, or a job a founder does every week.", avoid, x.format === "advice" ? ADVICE_EXAMPLES : SCRIPT_EXAMPLES));
        await save(week, x, d, "writer"); avoid.push(d.topic ?? d.title ?? ""); written++;
      }
    }
    const theme = ((await selectRows("loop_items", `select=title,body&week=eq.${week}&platform=eq.instagram`)) as any[]).map((i) => i.title).filter(Boolean).join(", ");
    const brief = `This week's videos are: ${theme}. A few posts can support them from another side. Don't retell them.`;

    // 3. LinkedIn, then X in small groups so one bad answer can't sink the week.
    const li = rest.filter((x) => x.platform === "linkedin");
    const groups: { slots: Slot[]; ex: string; what: string }[] = [];
    if (li.length) groups.push({ slots: li, ex: LI_EXAMPLES, what: "the LinkedIn posts" });
    const xs = rest.filter((x) => x.platform === "x");
    for (let k = 0; k < xs.length; k += 8) groups.push({ slots: xs.slice(k, k + 8), ex: X_EXAMPLES, what: `X posts ${k + 1} to ${Math.min(k + 8, xs.length)} of ${xs.length}` });
    for (const g of groups) {
      await say(`Writing ${g.what}`);
      const drafts = await writeSome(spend, m, g.slots, brief, avoid, g.ex);
      avoid.push(...drafts.map((d) => d.topic ?? "").filter(Boolean));
      const done = await checkAndRepair(spend, m, drafts);
      for (let k = 0; k < done.length; k++) if (done[k].body) { await save(week, g.slots[k], done[k], "writer"); written++; }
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
