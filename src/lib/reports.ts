// The scheduled Telegram messages in 9.3: the 9:30 morning ping and the Friday 18:00 report (section 12).
// Numbers come straight from the database; nothing is estimated except Send Desk minutes (7.7 budget).

import { addDays, todayIst } from "./dates";
import { insertIgnore, selectRows } from "./supabase";
import { warmupLine } from "./warmup";
import { seedLine } from "./email-sender";
import { topicTally } from "./content/write";

const SECONDS: Record<string, number> = { li_request: 8, li_message: 12, x_follow: 5, x_dm: 10 };
const STOPPED = "(held,replied,interested,call,pilot_paid,client,not_now,lost,do_not_contact,finished)";
const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`).toISOString();
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : "n/a");

/** Replies still waiting for Abhinav's answer. */
async function waitingReplies() {
  return (await selectRows("replies",
    "select=id,channel,received_at,classification,founders!inner(first_name,last_name,company,status)&kind=eq.reply&handled_by_abhinav=eq.false&is_test=eq.false&founders.status=in.(replied,interested)&order=received_at.asc")) as any[];
}

export async function morningPing(today = todayIst()): Promise<{ text: string; worthSending: boolean }> {
  const due = (await selectRows("touches",
    `select=kind,founder_id,founders!inner(status)&channel=in.(linkedin,x)&status=in.(scheduled,ready)&is_test=eq.false&due_date=lte.${today}&founders.status=not.in.${STOPPED}`)) as any[];
  // X DMs need a counting signal from the last 14 days (10.1); an accepted request isn't one.
  const since14 = new Date(Date.now() - 14 * 86400_000).toISOString();
  const signals = new Set(((await selectRows("signals", `select=founder_id&kind=neq.li_accepted&seen_at=gte.${encodeURIComponent(since14)}`)) as any[]).map((s) => s.founder_id));
  const desk = due.filter((t) => t.kind !== "x_dm" || signals.has(t.founder_id));
  const minutes = Math.max(desk.length ? 1 : 0, Math.round(desk.reduce((s, t) => s + (SECONDS[t.kind] ?? 10), 0) / 60));
  const calls = (await selectRows("founders", "select=first_name,company&status=eq.call")) as any[];
  const waiting = await waitingReplies();
  const rechecks = (await selectRows("founders", `select=first_name,company&status=eq.not_now&recheck_date=lte.${today}`)) as any[];

  const lines = [
    "☀️ Good morning",
    `Send Desk: ${desk.length} action${desk.length === 1 ? "" : "s"}${desk.length ? `, about ${minutes} min` : ""}`,
    `Calls: ${calls.length ? calls.map((c) => `${c.first_name} (${c.company})`).join(", ") : "none booked"}`,
    `Waiting on you: ${waiting.length ? waiting.map((r) => `${r.founders.first_name} (${r.founders.company}, ${r.channel})`).join(", ") : "nothing"}`,
  ];
  if (rechecks.length) lines.push(`Recheck today: ${rechecks.map((c) => `${c.first_name} (${c.company})`).join(", ")}`);
  const warm = await warmupLine(today).catch(() => null);
  if (warm) lines.push(warm);
  const seed = await seedLine().catch(() => null);
  if (seed) lines.push(seed);
  const weekend = [0, 6].includes(new Date(`${today}T00:00:00Z`).getUTCDay());
  return { text: lines.join("\n"), worthSending: !weekend || waiting.length > 0 || calls.length > 0 };
}

/** Real Send Desk minutes a day, from the key-press log: gaps between actions, each capped at 2 minutes. */
async function deskMinutes(since: string): Promise<number | null> {
  const log = (await selectRows("desk_log", `select=at,action&at=gte.${encodeURIComponent(since)}&order=at.asc&limit=5000`)) as any[];
  const acts = log.filter((l) => ["done", "skip", "not_connected", "replied"].includes(l.action));
  if (!acts.length) return null;
  const byDay = new Map<string, number[]>();
  for (const l of acts) {
    const d = todayIst(new Date(l.at));
    byDay.set(d, [...(byDay.get(d) ?? []), Date.parse(l.at)]);
  }
  let total = 0;
  for (const times of byDay.values()) {
    total += 15; // the first action of the day
    for (let i = 1; i < times.length; i++) total += Math.min(120, (times[i] - times[i - 1]) / 1000);
  }
  return Math.round(total / 60 / byDay.size);
}

const count = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};

export type FridayNumbers = Record<string, number | string | null>;

export async function fridayReport(today = todayIst(), experimentLines: string[] = []): Promise<{ text: string; numbers: FridayNumbers }> {
  const from = addDays(today, -6);
  const since = istStart(from);
  const settings = (await selectRows("settings", "select=key,value&key=in.(weekly_targets)")) as any[];
  const T = { founders_started: 80, held_share: 0.25, li_acceptance: 0.3, reply_rate: 0.05, interested: 2, pilots_month_one: 2, bounce_rate: 0.02, desk_minutes: 15,
    ...((settings.find((x) => x.key === "weekly_targets")?.value as object) ?? {}) } as Record<string, number>;

  const sent = (await selectRows("touches", `select=founder_id,kind,day&status=eq.sent&is_test=eq.false&sent_at=gte.${since}`)) as any[];
  const started = new Set(sent.filter((t) => t.day === 1).map((t) => t.founder_id)).size;
  const researched = (await selectRows("founders", `select=status,status_reason&researched_at=gte.${since}`)) as any[];
  const heldRows = researched.filter((f) => f.status === "held");
  const held = heldRows.length;
  const topHeld = count(heldRows, (f) => String(f.status_reason ?? "unknown").split(/[:;(]/)[0].trim().slice(0, 60))[0];
  const liSent = sent.filter((t) => t.kind === "li_request").length;
  const accepted = (await selectRows("signals", `select=id&kind=eq.li_accepted&is_test=eq.false&seen_at=gte.${since}`)).length;
  const replies = (await selectRows("replies",
    `select=channel,classification,founders(first_name,company)&kind=eq.reply&is_test=eq.false&received_at=gte.${since}&order=received_at.asc`)) as any[];
  const contacted = new Set(sent.map((t) => t.founder_id)).size;
  const interested = replies.filter((r) => r.classification === "details" || r.classification === "price").length;
  const pilots = (await selectRows("pilots", `select=id&is_test=eq.false&refunded=eq.false&created_at=gte.${since}`)).length;
  const monthStart = `${today.slice(0, 7)}-01`;
  const pilotsMonth = (await selectRows("pilots", `select=id&is_test=eq.false&refunded=eq.false&created_at=gte.${istStart(monthStart)}`)).length;
  const emails = sent.filter((t) => String(t.kind).startsWith("email")).length;
  const bounceRows = (await selectRows("replies", `select=founders(email_source)&kind=eq.bounce&is_test=eq.false&received_at=gte.${since}`)) as any[];
  const bounces = bounceRows.length;
  const topBounce = count(bounceRows, (b) => String(b.founders?.email_source ?? "unknown"))[0];
  const views = (await selectRows("plan_events", `select=id&kind=eq.open&owner=eq.false&at=gte.${since}`)).length;
  const realMin = await deskMinutes(since);
  const estMin = Math.round(sent.filter((t) => SECONDS[t.kind]).reduce((s, t) => s + SECONDS[t.kind], 0) / 60 / 5);
  const deskMin = realMin ?? estMin;

  const rows: [string, string, boolean, string][] = [
    ["New founders started", `${started} (target ${T.founders_started})`, started >= T.founders_started, "Look at which step held up the list."],
    ["Held by self-check", `${held} of ${researched.length} (${pct(held, researched.length)}, target under ${Math.round(T.held_share * 100)}%)`, !researched.length || held / researched.length < T.held_share,
      topHeld ? `Most held: ${topHeld[0]} (${topHeld[1]}).` : "Check which self-check fails most."],
    ["LinkedIn acceptance", `${accepted} of ${liSent} (${pct(accepted, liSent)}, target ${Math.round(T.li_acceptance * 100)}%)`, !liSent || accepted / liSent >= T.li_acceptance, "Try a new LinkedIn headline, or notes on Premium."],
    ["Replies, any channel", `${replies.length} from ${contacted} founders (${pct(replies.length, contacted)}, target ${Math.round(T.reply_rate * 100)}%)`, !contacted || replies.length / contacted >= T.reply_rate, "Change the email opener first, then the subject, then targeting."],
    ["Interested replies", `${interested} (target ${T.interested})`, interested >= T.interested, "Check whether replies are polite thanks or real interest."],
    ["Pilots paid", `${pilots} this week, ${pilotsMonth} this month (target ${T.pilots_month_one} in month one)`, true,
      views >= 5 && !pilots ? "Page views without payments mean the page, not the email." : ""],
    ["Bounce rate", `${bounces} of ${emails} emails (${pct(bounces, emails)}, target under ${Math.round(T.bounce_rate * 100)}%)`, !emails || bounces / emails < T.bounce_rate,
      topBounce ? `Most bounces came from ${topBounce[0]} addresses (${topBounce[1]}).` : "Find which source gave the bad addresses."],
    ["Send Desk time", `about ${deskMin} min a day${realMin === null ? " (estimate)" : ""} (target under ${T.desk_minutes})`, deskMin < T.desk_minutes, "See which actions were slowest."],
  ];
  const miss = rows.find((r) => !r[2]);
  const lines = [
    `📊 Friday report, ${from} to ${today}`,
    ...rows.map(([n, v, ok]) => `${ok ? "✓" : "✗"} ${n}: ${v}`),
    `Plan page views: ${views}`,
    "",
    replies.length ? `Replies this week:\n${replies.map((r) => `• ${r.founders?.first_name ?? "?"} (${r.founders?.company ?? "?"}) on ${r.channel}: ${r.classification ?? "unclassified"}`).join("\n")}` : "Replies this week: none",
    ...(experimentLines.length ? experimentLines : ["Experiment: none running."]),
  ];

  // After about 200 founders (end of January): which channel and touch the replies come from.
  const everContacted = new Set(((await selectRows("touches", "select=founder_id&status=eq.sent&is_test=eq.false")) as any[]).map((t) => t.founder_id)).size;
  if (everContacted >= 200) {
    const all = (await selectRows("replies", "select=founder_id,channel,received_at&kind=eq.reply&is_test=eq.false")) as any[];
    const touches = (await selectRows("touches", "select=founder_id,kind,sent_at&status=eq.sent&is_test=eq.false")) as any[];
    const lastTouch = (r: any) => touches.filter((t) => t.founder_id === r.founder_id && t.sent_at <= r.received_at)
      .sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)))[0]?.kind ?? "none";
    lines.push("", `Where replies come from (${everContacted} founders so far):`,
      ...count(all, (r) => `${r.channel} after ${lastTouch(r)}`).slice(0, 6).map(([k, n]) => `• ${k}: ${n}`));
  }

  // After four weeks of sending: proposed targets from the actual numbers (section 12).
  const [first] = (await selectRows("touches", "select=sent_at&status=eq.sent&is_test=eq.false&order=sent_at.asc&limit=1")) as any[];
  if (first && Date.parse(first.sent_at) <= Date.parse(istStart(addDays(today, -28)))) {
    const s4 = istStart(addDays(today, -27));
    const sent4 = (await selectRows("touches", `select=founder_id,day&status=eq.sent&is_test=eq.false&sent_at=gte.${s4}`)) as any[];
    const rep4 = (await selectRows("replies", `select=id&kind=eq.reply&is_test=eq.false&received_at=gte.${s4}`)).length;
    const c4 = new Set(sent4.map((t) => t.founder_id)).size;
    const st4 = new Set(sent4.filter((t) => t.day === 1).map((t) => t.founder_id)).size;
    lines.push("", `Proposed targets from the last 4 weeks: ${Math.round(st4 / 4)} founders a week, replies ${pct(rep4, c4)} or better. Change them in Settings if they look right.`);
  }

  // Content (13.2a): what went out, and the topics that brought founders (not likes).
  const posted = (await selectRows("content_posts", `select=platform,status&origin=eq.agent&is_test=eq.false&post_day=gte.${from}&post_day=lte.${today}`)) as any[];
  if (posted.length) {
    const n = (pl: string, st: string) => posted.filter((p) => p.platform === pl && p.status === st).length;
    const tally = await topicTally(7).catch(() => []);
    lines.push("", `Content: ${n("x", "posted")} X posts and ${n("linkedin", "posted")} LinkedIn posts went out, ${posted.filter((p) => p.status === "killed").length} killed, ${posted.filter((p) => p.status === "held").length} held by the self-check.`,
      `Topics that brought founders: ${tally.length ? tally.slice(0, 3).map((t) => `${t.topic} (${t.founders})`).join(", ") : "none yet"}`);
  }

  lines.push("", `One change for next week: ${miss ? `${miss[0]} missed. ${miss[3]}` : "Nothing missed. Keep everything the same."}`);
  const spot = (await selectRows("founders", `select=first_name,company,slug&status=in.(queued,active)&researched_at=gte.${since}&limit=50`)) as any[];
  if (spot.length) {
    const pick = spot.sort(() => Math.random() - 0.5).slice(0, 5);
    lines.push(`Spot-check (optional): ${pick.map((f) => `${f.first_name} (${f.company})`).join(", ")}`);
  }
  const numbers: FridayNumbers = { started, held, researched: researched.length, accepted, liSent, replies: replies.length, contacted, interested, pilots, pilotsMonth, emails, bounces, views, deskMin };
  return { text: lines.join("\n"), numbers };
}

/** Keep the report so the dashboard can show it (section 12). */
export async function saveReport(weekEnd: string, text: string, numbers: FridayNumbers) {
  await insertIgnore("weekly_reports", [{ week_end: weekEnd, text, numbers }], "week_end");
}
