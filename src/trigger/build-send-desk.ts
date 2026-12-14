import { logger, schedules } from "@trigger.dev/sdk";
import { buildDeskQueue } from "../lib/desk-queue";

// Step 3: builds today's Send Desk queue at 15:30 IST (settings.send_desk_ready_time).
// Writes touch rows only. Nothing is sent: Abhinav presses every button himself.
export const buildSendDesk = schedules.task({
  id: "build-send-desk",
  machine: "micro",
  cron: { pattern: "30 15 * * *", timezone: "Asia/Kolkata" },
  maxDuration: 120,
  run: async () => {
    const result = await buildDeskQueue();
    logger.log("Send Desk queue built", result);
    return result;
  },
});
