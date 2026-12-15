// The content engine (section 13), on the smallest machine.
// - content-writer, 21:00 IST: writes the next day's posts, which then show on Today for the veto window.
//   Off while "Content engine" is paused. About $0.10 a day of writing, capped at content_daily_cap_usd.
// - content-poster, 12:00 IST: sleeps until each of today's slots and posts it, unless Abhinav killed it.
//   Off unless "Content engine" is on AND "Posting" is on (Abhinav, Dec 16: posting waits for his go).
// Sleeping isn't billed, so both together are about 60 short runs a month: well under $0.50.
import { logger, schedules, wait } from "@trigger.dev/sdk";
import { addDays, todayIst } from "../lib/dates";
import { getSettings, selectRows, updateRows } from "../lib/supabase";
import { alert } from "../lib/telegram";
import { writeDay } from "../lib/content/write";
import { refillKnowhow } from "../lib/content/knowhow";
import { linkedInDaysLeft, postToLinkedIn, postToX, postUrl } from "../lib/content/post";

const writingOn = (s: Record<string, unknown>) => s.pause_everything !== true && s.content_paused === false;
const postingOn = (s: Record<string, unknown>) => writingOn(s) && s.content_posting === true;

export const contentWriterTask = schedules.task({
  id: "content-writer",
  machine: "micro",
  cron: { pattern: "0 21 * * *", timezone: "Asia/Kolkata" },
  queue: { concurrencyLimit: 1 },
  retry: { maxAttempts: 1 },
  maxDuration: 900,
  run: async () => {
    const s = await getSettings();
    if (!writingOn(s)) return { skipped: "the content engine is paused in Settings" };
    // Keep the know-how bank stocked: refill when fewer than 12 unused items are left.
    const unused = ((await selectRows("knowhow", "select=id&used=eq.0&limit=12")) as any[]).length;
    const refill = unused < 12 ? await refillKnowhow().catch((e) => `refill failed: ${(e as Error).message}`) : null;
    const day = addDays(todayIst(), 1);
    const summary = await writeDay(day);
    logger.log("Written", { day, summary, refill });
    const days = await linkedInDaysLeft().catch(() => null);
    if (days !== null && days <= 7) await alert({ kind: "problem", dedupeKey: `li-expiry:${todayIst()}`,
      text: `⚠️ The LinkedIn sign-in runs out in ${Math.max(0, days)} day${days === 1 ? "" : "s"}.\nRun npm run connect:linkedin on your computer to sign in again.` });
    const held = summary.x.filter((x) => x.status === "held").length + (summary.linkedin?.status === "held" ? 1 : 0);
    if (held) await alert({ kind: "problem", dedupeKey: `content-held:${day}`,
      text: `⚠️ ${held} of tomorrow's post${held === 1 ? "" : "s"} failed the self-check after one rewrite, so ${held === 1 ? "its slot stays" : "their slots stay"} empty.\nThe rest are on Today for the veto window.` });
    return { day, summary, refill };
  },
});

export const contentPosterTask = schedules.task({
  id: "content-poster",
  machine: "micro",
  cron: { pattern: "0 12 * * *", timezone: "Asia/Kolkata" },
  queue: { concurrencyLimit: 1 },
  retry: { maxAttempts: 1 },     // never retry a whole posting day: a post must not go out twice
  maxDuration: 900,
  run: async () => {
    const s = await getSettings();
    if (!postingOn(s)) return { skipped: "posting is off in Settings" };
    const day = todayIst();
    const due = (await selectRows("content_posts",
      `select=id,platform,slot_at&post_day=eq.${day}&origin=eq.agent&is_test=eq.false&status=eq.scheduled&order=slot_at.asc`)) as any[];
    const done: string[] = [];
    for (const p of due) {
      if (Date.parse(p.slot_at) > Date.now() + 5_000) await wait.until({ date: new Date(p.slot_at) });
      // Look again right before posting: Abhinav may have killed it, or turned posting off.
      const now = await getSettings();
      if (!postingOn(now)) return { stopped: "posting was turned off during the day", posted: done };
      const row = ((await selectRows("content_posts", `select=id,platform,text,status&id=eq.${p.id}`)) as any[])[0];
      if (!row || row.status !== "scheduled") continue;
      await updateRows("content_posts", `id=eq.${p.id}`, { attempts: 1 });
      try {
        const id = row.platform === "x" ? await postToX(row.text) : await postToLinkedIn(row.text);
        await updateRows("content_posts", `id=eq.${p.id}&status=eq.scheduled`, { status: "posted", external_post_id: id, posted_at: new Date().toISOString() });
        done.push(postUrl(row.platform, id));
      } catch (e) {
        const msg = (e as Error).message.slice(0, 300);
        await updateRows("content_posts", `id=eq.${p.id}`, { status: "failed", post_error: msg });
        await alert({ kind: "problem", dedupeKey: `post-failed:${p.id}`,
          text: `⚠️ A ${row.platform === "x" ? "X" : "LinkedIn"} post didn't go out.\n${msg}` });
      }
    }
    return { day, posted: done };
  },
});
