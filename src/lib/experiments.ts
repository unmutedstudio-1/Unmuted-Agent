// The learning loop (spec 10.4). One test at a time, on one element; the first is the email 1
// subject line. Each new founder gets version A or B, balanced within W27 and within the after-Demo-Day
// founders. Measured by replies (any channel) and interested replies, counted 10 working days after
// the touch. A winner needs at least 100 founders per version and a clear lead: 5 points or more and
// about 95% sure (a two-proportion z-test). Variants change wording only, never price, guarantee or
// capacity, and each next test waits for Abhinav's OK in Settings.

import { chat } from "./llm";
import { Spend } from "./spend";
import { getSettings, inList, insertRows, selectRows, updateRows } from "./supabase";
import { todayIst, workingDay, type Ymd } from "./dates";

export type Element = "email_1_subject" | "email_1_cta" | "x_dm" | "li_message";
export type Experiment = {
  id: string; element: Element; variant_a: string; variant_b: string; status: string;
  started_at: string | null; approved_at: string | null; winner: string | null;
};
export type Arm = "a" | "b";

/** Which touch each element lives in. */
export const ELEMENT_KIND: Record<Element, "email_1" | "x_dm" | "li_message"> = {
  email_1_subject: "email_1", email_1_cta: "email_1", x_dm: "x_dm", li_message: "li_message",
};
export const ELEMENT_LABEL: Record<Element, string> = {
  email_1_subject: "email 1 subject line", email_1_cta: "email 1 call to action", x_dm: "X DM", li_message: "LinkedIn message",
};
/** 10.4: after a winner the next test is, in order: email 1 call to action, then X DM, then LinkedIn message. */
const NEXT: Partial<Record<Element, Element>> = { email_1_subject: "email_1_cta", email_1_cta: "x_dm", x_dm: "li_message" };
/** The fixed wording each later test varies (spec 8.3, 8.4, 8.6). {company} is filled per founder. */
export const FIXED_A: Partial<Record<Element, string>> = {
  email_1_cta: "Want me to map out your first two weeks?",
  x_dm: "Want the link?",
  li_message: "Happy to map out what that could look like for {company} if useful.",
};
const INTERESTED = new Set(["details", "price"]);

export async function runningExperiment(): Promise<Experiment | null> {
  const [e] = (await selectRows("experiments", "select=*&status=eq.running&order=created_at.asc&limit=1")) as any[];
  return e ?? null;
}

/** Version B's text for one touch. The subject has its own precomputed B (messages.subject_b). */
export function applyVariant(exp: Experiment, arm: Arm, text: string, company: string, subjectB?: string | null): string {
  if (arm === "a") return text;
  if (exp.element === "email_1_subject") return subjectB ?? text;
  const a = exp.variant_a.replaceAll("{company}", company);
  const b = exp.variant_b.replaceAll("{company}", company);
  return text.includes(a) ? text.replace(a, b) : text;
}

/** Finished tests where B won: their wording is now the standard for everyone (10.4). */
export async function winningVariants(): Promise<Experiment[]> {
  return (await selectRows("experiments", "select=*&status=eq.done&winner=eq.b")) as any[];
}

/** Text after every finished test's winner, then the running test's version for this founder. */
export function withVariants(text: string, company: string, subjectB: string | null, kind: string,
  won: Experiment[], running: Experiment | null, arm: Arm | null): string {
  let out = text;
  for (const w of won) if (ELEMENT_KIND[w.element] === kind) out = applyVariant(w, "b", out, company, subjectB);
  if (running && arm && ELEMENT_KIND[running.element] === kind) out = applyVariant(running, arm, out, company, subjectB);
  return out;
}

/** Give each founder A or B, keeping the two versions even inside each group (W27, after Demo Day). */
export async function assignArms(exp: Experiment, founders: { id: string; group: string | null }[]): Promise<Map<string, Arm>> {
  const kind = ELEMENT_KIND[exp.element];
  const have = (await selectRows("touches",
    `select=arm,founders(founder_group)&experiment_id=eq.${exp.id}&kind=eq.${kind}&arm=not.is.null`)) as any[];
  const count: Record<string, { a: number; b: number }> = {};
  const bucket = (g: string | null) => (g === "w27" ? "w27" : "after");
  for (const t of have) {
    const g = bucket(t.founders?.founder_group ?? null);
    count[g] ??= { a: 0, b: 0 };
    count[g][t.arm as Arm]++;
  }
  const out = new Map<string, Arm>();
  for (const f of founders) {
    const g = bucket(f.group);
    count[g] ??= { a: 0, b: 0 };
    const c = count[g];
    const arm: Arm = c.a < c.b ? "a" : c.b < c.a ? "b" : Math.random() < 0.5 ? "a" : "b";
    c[arm]++;
    out.set(f.id, arm);
  }
  return out;
}

export type ArmStats = { sent: number; measured: number; replies: number; interested: number; repliesSoFar: number };
export type Stats = { a: ArmStats; b: ArmStats; firstSent: string | null };

/** Replies on any channel within 10 working days of the touch, per version. */
export async function experimentStats(exp: Experiment, today: Ymd = todayIst()): Promise<Stats> {
  const s = await getSettings();
  const days = Number(s.experiment_measure_days ?? 10);
  const kind = ELEMENT_KIND[exp.element];
  const sent = (await selectRows("touches",
    `select=founder_id,arm,sent_at&experiment_id=eq.${exp.id}&kind=eq.${kind}&status=eq.sent&is_test=eq.false&arm=not.is.null`)) as any[];
  const empty = (): ArmStats => ({ sent: 0, measured: 0, replies: 0, interested: 0, repliesSoFar: 0 });
  const out: Stats = { a: empty(), b: empty(), firstSent: null };
  if (!sent.length) return out;
  const ids = [...new Set(sent.map((t) => String(t.founder_id)))];
  const replies: any[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    replies.push(...(await selectRows("replies",
      `select=founder_id,received_at,classification&kind=eq.reply&is_test=eq.false&founder_id=in.${inList(ids.slice(i, i + 150))}`)));
  }
  for (const t of sent) {
    const sentDay = todayIst(new Date(t.sent_at));
    const end = workingDay(sentDay, days);
    const mine = replies.filter((r) => String(r.founder_id) === String(t.founder_id) && r.received_at >= t.sent_at);
    const inWindow = mine.filter((r) => todayIst(new Date(r.received_at)) <= end);
    const st = out[t.arm as Arm];
    st.sent++;
    if (mine.length) st.repliesSoFar++;
    if (today > end) {
      st.measured++;
      if (inWindow.length) st.replies++;
      if (inWindow.some((r) => INTERESTED.has(r.classification))) st.interested++;
    }
    if (!out.firstSent || t.sent_at < out.firstSent) out.firstSent = t.sent_at;
  }
  return out;
}

/** Is there a winner? Needs min founders per version measured, a 5-point lead and |z| >= 1.96. */
export function judge(st: Stats, minPerArm: number): { winner: Arm | null; why: string } {
  const { a, b } = st;
  if (a.measured < minPerArm || b.measured < minPerArm) {
    return { winner: null, why: `too early: ${a.measured} and ${b.measured} founders measured, ${minPerArm} each needed` };
  }
  const ra = a.replies / a.measured, rb = b.replies / b.measured;
  const p = (a.replies + b.replies) / (a.measured + b.measured);
  const se = Math.sqrt(p * (1 - p) * (1 / a.measured + 1 / b.measured));
  const z = se ? (rb - ra) / se : 0;
  if (Math.abs(rb - ra) >= 0.05 && Math.abs(z) >= 1.96) {
    return { winner: rb > ra ? "b" : "a", why: `${pctOf(ra)} against ${pctOf(rb)}, a clear lead` };
  }
  return { winner: null, why: `no clear lead yet (${pctOf(ra)} against ${pctOf(rb)})` };
}

const pctOf = (x: number) => `${Math.round(x * 1000) / 10}%`;

/** One line per version for the Friday report. */
export function statsLines(exp: Experiment, st: Stats): string[] {
  const line = (arm: Arm, label: string) => {
    const x = st[arm];
    const rate = x.measured ? ` (${pctOf(x.replies / x.measured)} replied, ${x.interested} interested)` : "";
    return `  ${arm.toUpperCase()} ${label}: ${x.sent} sent, ${x.measured} measured${rate}, ${x.repliesSoFar} replies so far`;
  };
  return [line("a", `"${exp.variant_a}"`), line("b", `"${exp.variant_b}"`)];
}

/** Draft version B for the next element: wording only, never price, guarantee or capacity. */
async function draftVariant(element: Element, a: string): Promise<string> {
  const s = await getSettings();
  const spend = new Spend("experiment-draft", null, 0.05);
  const system = [
    "You rewrite one line of a cold outreach message from Abhinav, who runs Unmuted, a media team for YC founders.",
    "Write one alternative line that could beat the original. Keep the same meaning and length, plain words, no em dashes, no hype.",
    "Never change or mention price, the refund guarantee, capacity, dates or results. Keep any {company} placeholder exactly.",
    "Reply with the new line only.",
  ].join("\n");
  const text = await chat(spend, String(s.model_research), system, `Element: ${ELEMENT_LABEL[element]}.\nOriginal line: ${a}`, { maxTokens: 200, label: "experiment-draft" });
  return text.trim().replace(/^["']|["']$/g, "").replace(/—/g, ",");
}

/**
 * Friday (spec 4.3): update the running test's numbers, call a winner when there is one, and draft
 * the next test for Abhinav's OK. Returns the report lines.
 */
export async function learningLoop(today: Ymd = todayIst()): Promise<string[]> {
  const exp = await runningExperiment();
  if (!exp) {
    const [planned] = (await selectRows("experiments", "select=*&status=eq.planned&order=created_at.asc&limit=1")) as any[];
    return planned
      ? [`Experiment: next test (${ELEMENT_LABEL[planned.element as Element]}) is waiting for your OK in Settings.`]
      : ["Experiment: none running."];
  }
  const s = await getSettings();
  const min = Number(s.experiment_min_per_arm ?? 100);
  const st = await experimentStats(exp, today);
  await updateRows("experiments", `id=eq.${exp.id}`, {
    sends_a: st.a.sent, sends_b: st.b.sent, replies_a: st.a.replies, replies_b: st.b.replies,
    ...(st.firstSent && !exp.started_at ? { started_at: st.firstSent } : {}),
  });
  const verdict = judge(st, min);
  const lines = [`Experiment: ${ELEMENT_LABEL[exp.element]}. ${verdict.winner ? "Winner found." : verdict.why[0].toUpperCase() + verdict.why.slice(1) + "."}`, ...statsLines(exp, st)];
  if (!verdict.winner) return lines;

  await updateRows("experiments", `id=eq.${exp.id}`, {
    status: "done", winner: verdict.winner, ended_at: new Date().toISOString(), result: { ...st, why: verdict.why },
  });
  lines.push(`  Version ${verdict.winner.toUpperCase()} wins: ${verdict.why}. It becomes the standard wording.`);
  const next = NEXT[exp.element];
  if (next) {
    const a = FIXED_A[next]!;
    let b = "";
    try { b = await draftVariant(next, a); } catch { b = ""; }
    await insertRows("experiments", { element: next, variant_a: a, variant_b: b || a, status: "planned", note: "Drafted by the agent; starts after your OK." });
    lines.push(`  Next test drafted: ${ELEMENT_LABEL[next]}. Approve it in Settings to start.`);
  }
  return lines;
}
