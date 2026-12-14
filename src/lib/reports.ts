// The scheduled Telegram messages in 9.3: the 9:30 morning ping and the Friday 18:00 report (section 12).
// Numbers come straight from the database; nothing is estimated except Send Desk minutes (7.7 budget).

import { addDays, todayIst } from "./dates";
import { selectRows } from "./supabase";
import { warmupLine } from "./warmup";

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
  const signals = new Set(((await selectRows("signals", "select=founder_id")) as any[]).map((s) => s.founder_id));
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
  const weekend = [0, 6].includes(new Date(`${today}T00:00:00Z`).getUTCDay());
  return { text: lines.join("\n"), worthSending: !weekend || waiting.length > 0 || calls.length > 0 };
}

export async function fridayReport(today = todayIst()): Promise<string> {
  const from = addDays(today, -6);
  const since = istStart(from);
  const sent = (await selectRows("touches", `select=founder_id,kind,day&status=eq.sent&is_test=eq.false&sent_at=gte.${since}`)) as any[];
  const started = new Set(sent.filter((t) => t.day === 1).map((t) => t.founder_id)).size;
  const researched = (await selectRows("founders", `select=status&researched_at=gte.${since}`)) as any[];
  const held = researched.filter((f) => f.status === "held").length;
  const liSent = sent.filter((t) => t.kind === "li_request").length;
  const accepted = (await selectRows("signals", `select=id&kind=eq.li_accepted&seen_at=gte.${since}`)).length;
  const replies = (await selectRows("replies",
    `select=channel,classification,founders(first_name,company)&kind=eq.reply&is_test=eq.false&received_at=gte.${since}&order=received_at.asc`)) as any[];
  const contacted = new Set(sent.map((t) => t.founder_id)).size;
  const interested = replies.filter((r) => r.classification === "details" || r.classification === "price").length;
  const pilots = (await selectRows("pilots", `select=id&created_at=gte.${since}`)).length;
  const emails = sent.filter((t) => String(t.kind).startsWith("email")).length;
  const bounces = (await selectRows("replies", `select=id&kind=eq.bounce&is_test=eq.false&received_at=gte.${since}`)).length;
  const deskDone = sent.filter((t) => SECONDS[t.kind]);
  const deskMin = Math.round(deskDone.reduce((s, t) => s + SECONDS[t.kind], 0) / 60 / 5);

  const rows: [string, string, boolean, string][] = [
    ["New founders started", `${started} (target 80)`, started >= 80, "Look at which step held up the list."],
    ["Held by self-check", `${held} of ${researched.length} (${pct(held, researched.length)}, target under 25%)`, !researched.length || held / researched.length < 0.25, "Check which self-check fails most."],
    ["LinkedIn acceptance", `${accepted} of ${liSent} (${pct(accepted, liSent)}, target 30%)`, !liSent || accepted / liSent >= 0.3, "Try a new LinkedIn headline, or notes on Premium."],
    ["Replies, any channel", `${replies.length} from ${contacted} founders (${pct(replies.length, contacted)}, target 5%)`, !contacted || replies.length / contacted >= 0.05, "Change the email opener first, then the subject, then targeting."],
    ["Interested replies", `${interested} (target 2)`, interested >= 2, "Check whether replies are polite thanks or real interest."],
    ["Pilots paid", `${pilots} this week (target 2 in month one)`, true, ""],
    ["Bounce rate", `${bounces} of ${emails} emails (${pct(bounces, emails)}, target under 2%)`, !emails || bounces / emails < 0.02, "Find which source gave the bad addresses."],
    ["Send Desk time", `about ${deskMin} min a day (target under 15)`, deskMin < 15, "See which actions were slowest."],
  ];
  const miss = rows.find((r) => !r[2]);
  const lines = [
    `📊 Friday report, ${from} to ${today}`,
    ...rows.map(([n, v, ok]) => `${ok ? "✓" : "✗"} ${n}: ${v}`),
    "",
    replies.length ? `Replies this week:\n${replies.map((r) => `• ${r.founders?.first_name ?? "?"} (${r.founders?.company ?? "?"}) on ${r.channel}: ${r.classification ?? "unclassified"}`).join("\n")}` : "Replies this week: none",
    "Experiment: none running yet (section 11 comes with step 7).",
    `One change for next week: ${miss ? `${miss[0]} missed. ${miss[3]}` : "Nothing missed. Keep everything the same."}`,
  ];
  const spot = (await selectRows("founders", `select=first_name,company,slug&status=in.(queued,active)&researched_at=gte.${since}&limit=50`)) as any[];
  if (spot.length) {
    const pick = spot.sort(() => Math.random() - 0.5).slice(0, 5);
    lines.push(`Spot-check (optional): ${pick.map((f) => `${f.first_name} (${f.company})`).join(", ")}`);
  }
  return lines.join("\n");
}
