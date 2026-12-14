// Scheduled Telegram messages (9.3): morning ping at 9:30 IST, Friday report at 18:00 IST.
import { schedules } from "@trigger.dev/sdk";
import { todayIst } from "../lib/dates";
import { fridayReport, morningPing } from "../lib/reports";
import { alert } from "../lib/telegram";

export const morningPingTask = schedules.task({
  id: "morning-ping",
  machine: "micro",
  cron: { pattern: "30 9 * * *", timezone: "Asia/Kolkata" },
  run: async () => {
    const today = todayIst();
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
    return { sent: await alert({ kind: "friday", text: await fridayReport(today), dedupeKey: `friday:${today}` }) };
  },
});
