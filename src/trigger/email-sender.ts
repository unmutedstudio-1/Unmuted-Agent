// Email sender (spec 11), once a day at 10:00 IST on the smallest machine.
// It plans the next day of sends (each in the founder's own 7 to 9 AM), then sleeps until each send
// time. Sleeping is free on Trigger.dev, so this is about 30 runs a month and well under $0.50.
// While email is paused (the Settings switch), it does nothing.
import { logger, schedules, wait } from "@trigger.dev/sdk";
import { bounceCheck, planDay, postmasterCheck, seedCheck, sendPlanned, sendSeeds, syncEmailTouches, type SendResult } from "../lib/email-sender";
import { getSettings } from "../lib/supabase";

export const emailSender = schedules.task({
  id: "email-sender",
  machine: "micro",
  cron: { pattern: "0 10 * * *", timezone: "Asia/Kolkata" },
  queue: { concurrencyLimit: 1 },
  maxDuration: 900,
  run: async () => {
    const s = await getSettings();
    if (s.pause_everything === true || s.email_paused !== false) return { skipped: "email is paused in Settings" };

    const created = await syncEmailTouches();
    const guard = {
      bounces: await bounceCheck(),
      postmaster: await postmasterCheck().catch((e) => `error: ${(e as Error).message}`),
      seeds: await seedCheck().catch((e) => `error: ${(e as Error).message}`),
    };
    const plan = await planDay();
    logger.log("Plan", { created, guard, planned: plan.planned.map((p) => `${p.sendAt.toISOString()} ${p.label} from ${p.mailbox}`), waiting: plan.waiting, skipped: plan.skipped });
    const seeds = await sendSeeds(plan.planned);

    const results: SendResult[] = [];
    for (const p of plan.planned) {
      if (p.sendAt.getTime() > Date.now() + 5_000) await wait.until({ date: p.sendAt });
      results.push(await sendPlanned(p));
    }
    return { created, guard, seeds, results, waiting: plan.waiting.length, skipped: plan.skipped };
  },
});
