// The Unmuted Loop's cloud jobs, all on the smallest machine.
// - loop-write, loop-rewrite, loop-giveaway: only when a button on This week or Giveaways is pressed.
// - loop-friday, Fridays 07:00 IST: writes next week and makes its files. Off until loop_friday_on.
// - loop-poster, 08:50 New York: sleeps until each of today's times and sends approved posts. Off until loop_posting_on.
// Sleeping isn't billed. About 35 scheduled runs a month.
import { logger, schedules, task, wait } from "@trigger.dev/sdk";
import { easternDay, nextMonday } from "../../web/lib/loop-rules";
import { todayIst } from "../lib/dates";
import { makeGiveaway } from "../lib/loop/giveaway";
import { closeHalfSent, dayPosts, loopBlocked, sendLoopPost } from "../lib/loop/poster";
import { rewriteItem, writeWeek } from "../lib/loop/write";
import { getSettings, selectRows } from "../lib/supabase";
import { alert } from "../lib/telegram";

const small = { machine: "micro" as const, retry: { maxAttempts: 1 }, maxDuration: 1500 };

export const loopWrite = task({ id: "loop-write", ...small, queue: { concurrencyLimit: 1 }, run: async (p: { week: string }) => writeWeek(p.week) });
export const loopRewrite = task({ id: "loop-rewrite", ...small, run: async (p: { id: string; note: string }) => rewriteItem(p.id, p.note) });
export const loopGiveaway = task({ id: "loop-giveaway", ...small, queue: { concurrencyLimit: 2 }, run: async (p: { id: string; note?: string | null }) => makeGiveaway(p.id, p.note ?? null) });

export const loopFriday = schedules.task({
  id: "loop-friday", ...small, maxDuration: 3500,
  cron: { pattern: "0 7 * * 5", timezone: "Asia/Kolkata" },
  run: async () => {
    const s = await getSettings();
    if (s.loop_friday_on !== true || s.pause_everything === true) return { skipped: "the Friday writer is off in Settings" };
    const week = nextMonday(todayIst());
    const w = await writeWeek(week);
    const tut = (await selectRows("loop_items", `select=id&week=eq.${week}&format=eq.tutorial&order=slot_at.asc`)) as any[];
    const made = new Set(((await selectRows("loop_giveaways", `select=item_id&week=eq.${week}`)) as any[]).map((g) => g.item_id));
    const files: string[] = [];
    for (const t of tut) if (!made.has(t.id)) files.push((await makeGiveaway(t.id)).status);
    logger.log("Friday", { week, w, files });
    await alert({ kind: "friday", dedupeKey: `loop-friday:${week}`, text: `Next week is written and waiting for your yes.\n${w.written + w.finished} posts and scripts, files: ${files.join(", ") || "none"}.${w.message ? `\n${w.message}` : ""}\nOpen This week in the dashboard.` });
    return { week, w, files };
  },
});

export const loopPoster = schedules.task({
  id: "loop-poster", ...small, queue: { concurrencyLimit: 1 },
  cron: { pattern: "50 8 * * *", timezone: "America/New_York" },
  run: async (payload) => {
    const day = easternDay(payload.timestamp);
    const off = loopBlocked(await getSettings());
    if (off) return { skipped: off };
    await closeHalfSent(day);
    const out: string[] = [];
    for (const p of await dayPosts(day)) {
      if (p.post_state) continue;
      if (Date.parse(p.slot_at) > Date.now() + 5_000) await wait.until({ date: new Date(p.slot_at) });
      const r = await sendLoopPost(p.id);
      out.push(r.url ?? `not sent: ${r.why}`);
    }
    return { day, out };
  },
});
