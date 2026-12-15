// Scheduled Telegram messages (9.3): morning ping at 9:30 IST, Friday report and learning loop at 18:00 IST.
import { schedules } from "@trigger.dev/sdk";
import { todayIst } from "../lib/dates";
import { fridayReport, morningPing, saveReport } from "../lib/reports";
import { learningLoop } from "../lib/experiments";
import { alert } from "../lib/telegram";
import { draftRechecks } from "../lib/rechecks";

export const morningPingTask = schedules.task({
  id: "morning-ping",
  machine: "micro",
  cron: { pattern: "30 9 * * *", timezone: "Asia/Kolkata" },
  run: async () => {
    const today = todayIst();
    // Not-now rechecks due today get their check-back drafted first, for the Today page (8.8).
    await draftRechecks(today).catch(() => undefined);
    const ping = await morningPing(today);
    if (!ping.worthSending) return { sent: false, reason: "weekend, nothing waiting" };
    return { sent: await alert({ kind: "morning", text: ping.text, dedupeKey: `morning:${today}` }) };
  },
});

export const fridayReportTask = schedules.task({
  id: "friday-report",
  machine: "micro",
  cron: { pattern: "0 18 * * 5", timezone: "Asia/Kolkata" },
  run: async () => {
    const today = todayIst();
    // The learning loop runs first, so the report carries the test's latest numbers (10.4).
    const experiment = await learningLoop(today);
    const report = await fridayReport(today, experiment);
    await saveReport(today, report.text, report.numbers);
    return { sent: await alert({ kind: "friday", text: report.text, dedupeKey: `friday:${today}` }) };
  },
});
