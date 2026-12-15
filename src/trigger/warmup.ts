// Free mailbox warm-up (Abhinav, Dec 15), once a day at 10:15 IST on the smallest machine.
// It plans the day (10:30 to 18:30 IST), sleeps until each send, then checks where every email landed
// and moves spam ones to the inbox. Sleeping is not billed, so this is about 30 runs a month; with
// 40 to 60 sends a day of about a second each, well under $0.50 a month. Writing the emails uses the
// cheap model: about 50 short calls a day, a few cents a month.
// Off when warmup_paused is true or "Pause everything" is on. It never emails founders.
import { logger, schedules, wait } from "@trigger.dev/sdk";
import { todayIst } from "../lib/dates";
import { Spend } from "../lib/spend";
import { getSettings } from "../lib/supabase";
import { checkPlacement, participants, perBoxForDay, planDay, sendEvent } from "../lib/warmup";
import { seedCheck, sendWarmupSeeds } from "../lib/email-sender";

export const warmupTask = schedules.task({
  id: "mailbox-warmup",
  machine: "micro",
  cron: { pattern: "15 10 * * *", timezone: "Asia/Kolkata" },
  queue: { concurrencyLimit: 1 },
  maxDuration: 1800,
  run: async () => {
    const s = await getSettings();
    if (s.pause_everything === true || s.warmup_paused === true) return { skipped: "warm-up is paused in Settings" };
    const day = todayIst();
    const perBox = perBoxForDay(day, String(s.warmup_start), String(s.warmup_full_date), Number(s.warmup_target_per_day ?? 10));
    if (!perBox) return { skipped: `warm-up starts ${s.warmup_start}` };

    const { senders, recipients } = await participants();
    // The outside seed test (10.5) while email is off: check yesterday's seeds, then send today's.
    // Once email is on, the email sender runs the seed test instead, with auto-pause.
    const emailOn = s.email_paused === false && s.pause_everything !== true;
    const seed = emailOn ? null : {
      checked: await seedCheck({ pause: false }).catch((e) => `error: ${(e as Error).message}`),
      sent: await sendWarmupSeeds(senders).catch((e) => [`error: ${(e as Error).message}`]),
    };
    logger.log("Seed test", { seed });
    const plan = planDay(day, senders, recipients, perBox, Number(s.warmup_reply_share ?? 0.4));
    logger.log("Plan", { day, perBox, events: plan.map((e) => `${e.at.toISOString()} ${e.kind} ${e.from} -> ${e.to}`) });

    const spend = new Spend(`warmup-${day}`, null, 0.25);
    const model = String(s.model_research);
    const sentRows: any[] = [];
    const byId = new Map<number, any>();
    for (const e of plan) {
      if (e.at.getTime() > Date.now() + 5_000) await wait.until({ date: e.at });
      const s2 = await getSettings();
      if (s2.pause_everything === true || s2.warmup_paused === true) return { stopped: "paused during the day", sent: sentRows.length };
      const parent = e.kind === "reply" ? byId.get(e.parentId!) : null;
      if (e.kind === "reply" && (!parent || parent.error)) continue;
      const row = await sendEvent(day, e, parent, spend, model);
      byId.set(e.id, row);
      sentRows.push(row);
    }

    await wait.for({ minutes: 20 });
    const placement = await checkPlacement(day);
    return { day, perBox, seed, planned: plan.length, sent: sentRows.filter((r) => !r.error).length, placement, costUsd: spend.total };
  },
});
