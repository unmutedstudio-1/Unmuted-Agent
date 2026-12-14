import "server-only";
import { db } from "./supabase";

// One-tap status changes after a reply (spec 9.2 step 5), shared by the Telegram buttons and
// the takeover card. Callers must have checked who is asking first.

export type StatusAction = "interested" | "not_now" | "lost" | "active";

function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
function addDays(d: string, n: number): string {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/** 8.8: W27 rechecks 6 weeks before Demo Day; after Demo Day, in 8 weeks. Weekdays only. */
async function recheckDate(group: string | null): Promise<string> {
  const { data } = await db().from("settings").select("key,value").in("key", ["not_now_recheck", "demo_day_w27"]);
  const s = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const weeks = (s.not_now_recheck ?? {}) as { w27_weeks_before_demo_day?: number; after_demo_day_weeks?: number };
  const today = istToday();
  let d = addDays(today, 7 * Number(weeks.after_demo_day_weeks ?? 8));
  if (group === "w27") {
    const before = addDays(String(s.demo_day_w27 ?? "2027-03-24"), -7 * Number(weeks.w27_weeks_before_demo_day ?? 6));
    if (before > today) d = before;
  }
  while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, 1);
  return d;
}

export async function setFounderStatus(founderId: string, action: StatusAction, via: string) {
  const sb = db();
  const { data: f } = await sb.from("founders").select("id,first_name,company,founder_group,status").eq("id", founderId).single();
  if (!f) throw new Error("Founder not found.");
  const patch: Record<string, unknown> = { status: action, status_reason: `set to ${action.replace("_", " ")} (${via})` };
  let restored = 0;

  if (action === "not_now") patch.recheck_date = await recheckDate(f.founder_group);
  if (action === "active") {
    // 9.2 step 4: back to active means the agent may write again. Touches the reply stopped
    // come back if their day hasn't passed; the rest stay cancelled.
    const { data: back } = await sb.from("touches").update({ status: "scheduled", skip_reason: null })
      .eq("founder_id", founderId).eq("status", "cancelled").like("skip_reason", "replied%").gte("due_date", istToday()).select("id");
    restored = back?.length ?? 0;
    patch.recheck_date = null;
  } else {
    // Anything still scheduled stops (the reply already did this; a second tap is harmless).
    await sb.from("touches").update({ status: "cancelled", skip_reason: `status ${action}` })
      .eq("founder_id", founderId).in("status", ["scheduled", "ready"]);
  }
  await sb.from("founders").update(patch).eq("id", founderId);
  // The latest reply counts as handled once Abhinav has decided where it goes.
  if (action !== "active") {
    const { data: r } = await sb.from("replies").select("id").eq("founder_id", founderId).order("received_at", { ascending: false }).limit(1);
    if (r?.[0]) await sb.from("replies").update({ handled_by_abhinav: true }).eq("id", r[0].id);
  }
  await sb.from("telegram_log").insert({ founder_id: founderId, action: `status:${action}`, detail: via });
  return { name: f.first_name as string, company: f.company as string, recheck: (patch.recheck_date as string) ?? null, restored };
}
