import "server-only";
import { db } from "./supabase";
import { checkWords, LATE_MIN, nextMonday, plusDays, weekSlots, type LoopItem } from "./loop-rules";

export const FIRST_WEEK = "2027-01-04";
export type Item = LoopItem & { image_url: string | null; post_state: "sending" | "posted" | "failed" | "skipped" | null; external_id: string | null; post_error: string | null };
export type Giveaway = {
  id: string; week: string; item_id: string | null; word: string; slug: string; promise: string; page: any; tests: any[]; status: "making" | "held" | "ready" | "approved";
  reason: string | null; started_at: string | null; cost_usd: number; updated_at: string;
};
export type WeekRow = { week: string; status: "idle" | "writing" | "failed"; message: string | null; started_at: string | null; cost_usd: number; updated_at: string };

export const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** From Friday it's next week's turn. Before that, the week that's live. */
export function currentWeek(): string {
  const today = todayIst(), wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const next = nextMonday(today), w = [5, 6, 0].includes(wd) ? next : plusDays(next, -7);
  return w < FIRST_WEEK ? FIRST_WEEK : w;
}
export const goodWeek = (w?: string) => (w && /^\d{4}-\d{2}-\d{2}$/.test(w) && new Date(`${w}T00:00:00Z`).getUTCDay() === 1 && w >= FIRST_WEEK && w <= plusDays(FIRST_WEEK, 7 * 104) ? w : null);

const fresh = (iso: string | null, min: number) => !!iso && Date.now() - Date.parse(iso) < min * 60_000;
export const making = (g: Giveaway) => g.status === "making" && fresh(g.started_at, 30);

export async function loadWeek(week: string) {
  const sb = db();
  const [w, i, g, s] = await Promise.all([
    sb.from("loop_weeks").select("*").eq("week", week).maybeSingle(),
    sb.from("loop_items").select("*").eq("week", week).order("slot_at", { ascending: true }),
    sb.from("loop_giveaways").select("*").eq("week", week),
    sb.from("settings").select("key,value").in("key", ["loop_posting_on", "pause_everything", "content_paused", "content_posting"]),
  ]);
  const bad = w.error ?? i.error ?? g.error ?? s.error;
  if (bad) throw new Error(bad.message);
  const row = w.data as WeekRow | null, items = (i.data ?? []) as Item[], files = (g.data ?? []) as Giveaway[];
  const set = Object.fromEntries((s.data ?? []).map((x) => [x.key, x.value]));
  const asked = row?.status === "idle" && row.message === "Asked for it" && fresh(row.updated_at, 2);
  const writing = (row?.status === "writing" && fresh(row.started_at, 30)) || asked;
  const total = weekSlots(week).length;
  return {
    row, items, files, writing, total,
    approved: items.filter((x) => x.status === "approved").length,
    posting: set.loop_posting_on === true && set.pause_everything !== true && !(set.content_paused === false && set.content_posting === true),
    busy: writing || items.some((x) => x.work) || files.some(making),
    message: writing ? (asked ? "Starting" : row?.message) : row?.message === "Asked for it" ? "It didn't start. Try again." : row?.status === "writing" ? "The last run stopped halfway. What it wrote is saved." : row?.message ?? null,
  };
}

/** What stops a yes, what to look at, for one item. */
export function review(i: Item, files: Giveaway[]) {
  const { mustFix, look } = checkWords(i);
  const f = files.find((x) => x.item_id === i.id);
  if (i.format === "tutorial" && f && f.word.toLowerCase() !== (i.caption?.match(/comment\s+["“']([^"”']+)["”']/i)?.[1] ?? "").trim().toLowerCase()) look.push(`The file was made for "${f.word}", but the caption says another word.`);
  if (i.platform !== "instagram" && i.body.length > 25000) mustFix.push("Too long to post.");
  if (i.platform === "linkedin" && i.body.length > 3000) mustFix.push("Over LinkedIn's 3,000 letters.");
  return { mustFix, look };
}
export const isPast = (at: string) => Date.now() - Date.parse(at) > LATE_MIN * 60_000;
