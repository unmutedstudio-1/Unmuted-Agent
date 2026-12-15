import "server-only";
import { io } from "next/cache";
import { db } from "./supabase";
import { loadDesk, settingsMap, todayIst } from "./queue";
import { SECONDS, SIGNAL_LABEL, type Desk } from "./types";

// Spec 7.8: the Today page, top to bottom. Every number is read from the database; nothing is invented.

export type WarmItem = { who: string; company: string | null; what: string; at: string; planUrl: string | null; test: boolean };
export type Problem = { title: string; fix: string };
export type RecheckItem = { id: string; slug: string; name: string; company: string; channel: string | null; saidOn: string | null; theirWords: string | null; planOpens: number; draft: string | null; openUrl: string; test: boolean };
export type Today = {
  today: string;
  money: { now: number; goal: number; clients: number; pilotsMonth: number; pilotPrice: number; clientMonthly: number };
  desk: Desk;
  deskCount: number;
  deskMinutes: number;
  calls: { name: string; company: string; planUrl: string | null }[];
  warm: WarmItem[];
  week: { label: string; value: string; target: string | null; ok: boolean | null }[];
  posts: string;
  problems: Problem[];
  rechecks: RecheckItem[];
  report: { weekEnd: string; text: string } | null;
  doneForToday: boolean;
};

const istStart = (d: string) => new Date(`${d}T00:00:00+05:30`).toISOString();
const PLAN = (slug: string | null) => (slug ? `https://www.unmutedstudio.com/plan/${slug}?me=1` : null);

/** Monday of this IST week. */
function mondayOf(d: string): string {
  const x = new Date(`${d}T12:00:00Z`);
  const back = (x.getUTCDay() + 6) % 7;
  x.setUTCDate(x.getUTCDate() - back);
  return x.toISOString().slice(0, 10);
}

export async function loadToday(): Promise<Today> {
  await io();
  const today = todayIst();
  const sb = db();
  const s = await settingsMap(["money_goal_usd", "client_monthly_usd", "pilot_price_usd", "weekly_targets", "content_paused"]);
  const T = { founders_started: 80, reply_rate: 0.05, pilots_month_one: 2, ...(s.weekly_targets ?? {}) };

  // 1. Money: paid pilots this month and clients, against $10k a month.
  const month = `${today.slice(0, 7)}-01`;
  const [{ count: clients }, { count: pilotsMonth }] = await Promise.all([
    sb.from("founders").select("id", { count: "exact", head: true }).eq("status", "client"),
    sb.from("pilots").select("id", { count: "exact", head: true }).eq("is_test", false).eq("refunded", false).gte("created_at", istStart(month)),
  ]);
  const pilotPrice = Number(s.pilot_price_usd ?? 1000), clientMonthly = Number(s.client_monthly_usd ?? 4000);
  const money = {
    now: (clients ?? 0) * clientMonthly + (pilotsMonth ?? 0) * pilotPrice, goal: Number(s.money_goal_usd ?? 10000),
    clients: clients ?? 0, pilotsMonth: pilotsMonth ?? 0, pilotPrice, clientMonthly,
  };

  // 2 and 4. Replies and the Send Desk, exactly as the desk shows them.
  const desk = await loadDesk();
  const deskCount = desk.cards.length + desk.warmInbound.length;
  const deskMinutes = Math.max(deskCount ? 1 : 0, Math.round(desk.cards.reduce((n, c) => n + SECONDS[c.kind], 0) / 60 + desk.warmInbound.length * 0.25));

  // 3. Calls: founders who booked. Cal.com isn't connected yet, so no times.
  const { data: callRows } = await sb.from("founders").select("first_name,last_name,company,slug").eq("status", "call").limit(10);
  const calls = (callRows ?? []).map((f: any) => ({ name: [f.first_name, f.last_name].filter(Boolean).join(" "), company: f.company, planUrl: PLAN(f.slug) }));

  // 5. Warm now: anyone who engaged in the last 24 hours.
  const dayAgo = new Date(Date.now() - 86400000).toISOString();
  const [{ data: sig }, { data: inbound }] = await Promise.all([
    sb.from("signals").select("kind,seen_at,is_test, founders(first_name,last_name,company,slug)").neq("kind", "li_accepted")
      .gte("seen_at", dayAgo).not("founder_id", "is", null).order("seen_at", { ascending: false }).limit(20),
    sb.from("warm_inbound").select("name,handle,platform,signal_kind,seen_at,is_test").eq("status", "open").gte("seen_at", dayAgo)
      .order("seen_at", { ascending: false }).limit(10),
  ]);
  const warm: WarmItem[] = [
    ...(sig ?? []).map((x: any) => ({
      who: [x.founders?.first_name, x.founders?.last_name].filter(Boolean).join(" ") || "A founder", company: x.founders?.company ?? null,
      what: SIGNAL_LABEL[x.kind] ?? "showed interest", at: x.seen_at, planUrl: PLAN(x.founders?.slug ?? null), test: !!x.is_test,
    })),
    ...(inbound ?? []).map((w: any) => ({
      who: w.name ?? (w.platform === "x" ? `@${w.handle}` : w.handle.replace(/^linkedin\.com\/in\//, "")), company: null,
      what: `${SIGNAL_LABEL[w.signal_kind] ?? "showed interest"} (not a founder we track)`, at: w.seen_at, planUrl: null, test: !!w.is_test,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  // 6. This week, Monday to today, against the section 12 targets.
  const since = istStart(mondayOf(today));
  const [{ data: sentRows }, { count: replies }, { count: views }, { count: pilotsWeek }] = await Promise.all([
    sb.from("touches").select("founder_id,day").eq("status", "sent").eq("is_test", false).gte("sent_at", since),
    sb.from("replies").select("id", { count: "exact", head: true }).eq("kind", "reply").eq("is_test", false).gte("received_at", since),
    sb.from("plan_events").select("id", { count: "exact", head: true }).eq("kind", "open").eq("owner", false).gte("at", since),
    sb.from("pilots").select("id", { count: "exact", head: true }).eq("is_test", false).eq("refunded", false).gte("created_at", since),
  ]);
  const started = new Set((sentRows ?? []).filter((t: any) => t.day === 1).map((t: any) => t.founder_id)).size;
  const contacted = new Set((sentRows ?? []).map((t: any) => t.founder_id)).size;
  const rate = contacted ? (replies ?? 0) / contacted : 0;
  const week = [
    { label: "Founders started", value: String(started), target: String(T.founders_started), ok: started >= T.founders_started },
    { label: "Replies", value: `${replies ?? 0}${contacted ? ` (${Math.round(rate * 1000) / 10}%)` : ""}`, target: `${Math.round(T.reply_rate * 100)}%`, ok: contacted ? rate >= T.reply_rate : null },
    { label: "Plan page views", value: String(views ?? 0), target: null, ok: null },
    { label: "Pilots paid", value: `${pilotsWeek ?? 0} this week, ${pilotsMonth ?? 0} this month`, target: `${T.pilots_month_one} in month one`, ok: (pilotsMonth ?? 0) >= T.pilots_month_one ? true : null },
  ];

  // 7. Posts: content still runs in the current app until step 8 (section 13).
  const posts = s.content_paused !== false
    ? "Content still runs in the current app. Nothing here needs you."
    : "Content engine is on. No post needs you.";

  // 8. Problems: shown only when something is broken, each with its fix.
  const problems: Problem[] = [];
  const { data: boxes } = await sb.from("mailboxes").select("address,auto_paused,paused_reason,last_check_error");
  for (const b of (boxes ?? []) as any[]) {
    if (b.auto_paused) problems.push({ title: `${b.address} paused itself: ${b.paused_reason ?? "deliverability"}`, fix: "Check it in Settings, then resume it once the cause is fixed." });
    else if (b.last_check_error) problems.push({ title: `${b.address} couldn't be checked for replies`, fix: "Check the mailbox still exists and the Google key still works." });
  }
  // Problem alerts from the last 24 hours, minus any about a mailbox that has since been removed.
  const known = new Set(((boxes ?? []) as any[]).map((b) => String(b.address).toLowerCase()));
  const { data: alerts } = await sb.from("alerts").select("text,created_at").eq("kind", "problem").eq("is_test", false)
    .gte("created_at", dayAgo).order("created_at", { ascending: false }).limit(5);
  for (const a of (alerts ?? []) as any[]) {
    const mailbox = String(a.text).match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0]?.toLowerCase();
    if (mailbox && !known.has(mailbox)) continue;
    const [first, ...rest] = String(a.text).split("\n");
    problems.push({ title: first.replace(/^⚠️\s*/, ""), fix: rest.join(" ").trim() || "See the Telegram alert for the fix." });
  }
  const { count: bounces } = await sb.from("replies").select("id", { count: "exact", head: true }).eq("kind", "bounce").eq("is_test", false).gte("received_at", since);
  if ((bounces ?? 0) > 0) problems.push({ title: `${bounces} email${bounces === 1 ? "" : "s"} bounced this week`, fix: "Each bounced address is already on do-not-contact for email; that founder continues on LinkedIn and X." });
  const { data: beat } = await sb.from("heartbeats").select("ran_at").order("ran_at", { ascending: false }).limit(1);
  const lastBeat = (beat ?? [])[0]?.ran_at as string | undefined;
  if (lastBeat && Date.now() - Date.parse(lastBeat) > 30 * 3600000) problems.push({ title: "The nightly heartbeat hasn't run for over a day", fix: "Check the Trigger.dev dashboard for failed runs." });

  // Recheck today (8.8): "not now" founders whose recheck date has come, with the drafted check-back.
  const { data: due } = await sb.from("founders").select("id,slug,first_name,last_name,company,recheck_draft")
    .eq("status", "not_now").lte("recheck_date", today).order("recheck_date").limit(20);
  const rechecks: RecheckItem[] = [];
  for (const f of (due ?? []) as any[]) {
    const { data: rr } = await sb.from("replies").select("channel,text,received_at,thread_url").eq("founder_id", f.id).eq("kind", "reply")
      .order("received_at", { ascending: false }).limit(1);
    const r = (rr ?? [])[0] as any;
    const { data: ev } = await sb.from("plan_events").select("session").eq("founder_id", f.id).eq("owner", false).eq("kind", "open");
    const ch = r?.channel ?? null;
    const openUrl = r?.thread_url || (ch === "linkedin" ? "https://www.linkedin.com/messaging/" : ch === "x" ? "https://x.com/messages" : "https://mail.google.com/");
    const words = r?.text ? String(r.text).replace(/\s+/g, " ").trim() : null;
    rechecks.push({ id: f.id, slug: f.slug, name: [f.first_name, f.last_name].filter(Boolean).join(" "), company: f.company, channel: ch,
      saidOn: r?.received_at ? new Date(r.received_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Asia/Kolkata" }) : null,
      theirWords: words ? (words.length > 180 ? `${words.slice(0, 177)}...` : words) : null,
      planOpens: new Set(((ev ?? []) as any[]).map((e) => e.session)).size, draft: f.recheck_draft ?? null, openUrl, test: String(f.slug ?? "").startsWith("zz-test-") });
  }

  // The latest Friday report (section 12).
  const { data: rep } = await sb.from("weekly_reports").select("week_end,text").order("week_end", { ascending: false }).limit(1);
  const report = (rep ?? [])[0] ? { weekEnd: rep![0].week_end as string, text: rep![0].text as string } : null;

  const doneForToday = desk.replies.length === 0 && deskCount === 0 && rechecks.length === 0;
  return { today, money, desk, deskCount, deskMinutes, calls, warm, week, posts, problems, rechecks, report, doneForToday };
}
