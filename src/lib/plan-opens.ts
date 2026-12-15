// Plan page signals (spec 10.1, 10.2, 10.3). Two opens or a full minute on the page is a high
// signal; two opens with no reply also moves email 3 up to the next working day, as long as
// email 2 has already gone out (emails stay at most one a day, in order).
// Runs inside the hourly reply watcher, so it adds no Trigger.dev runs.
import { addDays, todayIst, weekday, type Ymd } from "./dates";
import { inList, insertRows, selectRows, updateRows } from "./supabase";
import { alert } from "./telegram";

const SESSION_GAP_MS = 30 * 60 * 1000; // two opens 30 minutes apart count as two visits, not a reload

/** Count separate visits: opens at least 30 minutes after the previous counted one. */
export function countVisits(opens: string[]): number {
  const times = opens.map((t) => Date.parse(t)).sort((a, b) => a - b);
  let n = 0, last = -Infinity;
  for (const t of times) if (t - last >= SESSION_GAP_MS) { n++; last = t; }
  return n;
}

function nextWorkingDay(after: Ymd): Ymd {
  let d = addDays(after, 1);
  while ([0, 6].includes(weekday(d))) d = addDays(d, 1);
  return d;
}

const STOPPED = ["held", "replied", "interested", "call", "pilot_paid", "client", "not_now", "lost", "do_not_contact", "finished"];

/**
 * Plan page signals (10.1, 10.2, 10.3), from the last 30 days of visits (Abhinav's own never count):
 * - two separate visits: a high signal once, and email 3 moves up to the next working day;
 * - a visit of a minute or more: a high signal once;
 * - three separate visits in one IST day: a loud alert, once per founder per day.
 */
export async function planOpens(now = new Date()) {
  const since = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const events = await selectRows("plan_events",
    `select=founder_id,kind,at,seconds&kind=in.(open,leave)&owner=eq.false&at=gte.${since}&order=at.asc&limit=5000`);
  const opens = new Map<string, string[]>();
  const long = new Set<string>();
  for (const e of events) {
    const id = String(e.founder_id);
    if (e.kind === "open") opens.set(id, [...(opens.get(id) ?? []), String(e.at)]);
    if (e.kind === "leave" && Number(e.seconds ?? 0) >= 60) long.add(id);
  }
  const twice = [...opens].filter(([, at]) => countVisits(at) >= 2).map(([id]) => id);
  const today = todayIst(now);
  const busyToday = [...opens]
    .filter(([, at]) => countVisits(at.filter((t) => todayIst(new Date(t)) === today)) >= 3)
    .map(([id]) => id);
  const candidates = [...new Set([...twice, ...long, ...busyToday])];
  if (!candidates.length) return { warm: 0, minute: 0, moved: 0, alerts: 0 };

  // Founders still in play: anyone who hasn't replied, paid or been stopped.
  const founders = (await selectRows("founders",
    `select=id,first_name,company,slug,status&id=in.${inList(candidates)}`)) as any[];
  const live = founders.filter((f) => !STOPPED.includes(f.status));
  const liveIds = live.map((f) => String(f.id));
  const had = liveIds.length
    ? (await selectRows("signals", `select=founder_id,kind&kind=in.(plan_opened_twice,plan_minute)&founder_id=in.${inList(liveIds)}`))
    : [];
  const has = (id: string, kind: string) => had.some((s) => String(s.founder_id) === id && s.kind === kind);

  const newTwice = liveIds.filter((id) => twice.includes(id) && !has(id, "plan_opened_twice"));
  const newMinute = liveIds.filter((id) => long.has(id) && !has(id, "plan_minute"));
  const rows = [
    ...newTwice.map((id) => ({ founder_id: id, kind: "plan_opened_twice", source: "plan_page", weight: "high", seen_at: now.toISOString() })),
    ...newMinute.map((id) => ({ founder_id: id, kind: "plan_minute", source: "plan_page", weight: "high", seen_at: now.toISOString() })),
  ];
  if (rows.length) await insertRows("signals", rows);

  // 10.3: two opens and no reply moves email 3 up (only after email 2 has gone).
  let moved = 0;
  const target = nextWorkingDay(today);
  const twiceActive = newTwice.filter((id) => live.find((f) => f.id === id)?.status === "active");
  const touches = twiceActive.length
    ? await selectRows("touches", `select=id,founder_id,kind,status,due_date&channel=eq.email&founder_id=in.${inList(twiceActive)}`)
    : [];
  for (const id of twiceActive) {
    const mine = touches.filter((t) => String(t.founder_id) === id);
    const e2 = mine.find((t) => t.kind === "email_2");
    const e3 = mine.find((t) => t.kind === "email_3");
    if (!e2 || e2.status !== "sent" || !e3 || e3.status !== "scheduled") continue;
    if (String(e3.due_date) <= target) continue;
    await updateRows("touches", `id=eq.${e3.id}`, { due_date: target });
    moved++;
  }

  // 10.2: a plan page opened three times in one day is worth hearing about now.
  let alerts = 0;
  for (const f of live.filter((x) => busyToday.includes(String(x.id)))) {
    const test = String(f.slug ?? "").startsWith("zz-test-"); // throwaway founders used in tests
    const r = await alert({
      kind: "reply_loud", loud: true, founderId: f.id, dedupeKey: `plan3:${f.id}:${today}`, isTest: test,
      text: `${test ? "[TEST] " : ""}🔥 ${f.first_name ?? "A founder"} (${f.company}) opened their plan page 3 times today.\nThey haven't replied yet. Their next LinkedIn or X action is on the Send Desk now.`,
      buttons: f.slug ? [[{ text: "Open their plan", url: `https://www.unmutedstudio.com/plan/${f.slug}?me=1` }]] : undefined,
    });
    if (r === "sent" || r === "held") alerts++;
  }
  return { warm: newTwice.length, minute: newMinute.length, moved, alerts };
}
