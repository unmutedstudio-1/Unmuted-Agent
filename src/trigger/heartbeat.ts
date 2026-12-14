import { logger, schedules } from "@trigger.dev/sdk";
import { insertRows } from "../lib/supabase";

// Build step 1: proves the scheduler runs on time in the cloud.
// Runs at the 23:30 IST day close (spec section 4.4). It only writes one row
// to the heartbeats table. It sends nothing to anyone.
export const heartbeat = schedules.task({
  id: "heartbeat",
  machine: "micro",
  cron: { pattern: "30 23 * * *", timezone: "Asia/Kolkata" },
  maxDuration: 60,
  run: async (payload, { ctx }) => {
    const [row] = await insertRows("heartbeats", {
      task: "heartbeat",
      run_id: ctx.run.id,
      trigger: payload.type.toLowerCase(), // "declarative" = the cron in this file
      note: `scheduled for ${new Date(payload.timestamp).toISOString()} (${payload.timezone})`,
    });
    logger.log("Heartbeat written", { row });
    return { heartbeatId: row?.id };
  },
});
