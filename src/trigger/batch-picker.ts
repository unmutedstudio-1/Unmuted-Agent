// Nightly batch picker (spec 4.3, 4.4): at 01:00 IST on weeknights, pick the next batch day's 20
// founders. Off until Abhinav turns on batch_picker_enabled in Settings; research of the picks
// only runs when batch_research_enabled is on too.
//
// Cost (Trigger.dev under $5 a month): one micro run per weeknight, about 22 runs a month, and it
// stops at the switch check when picking is off. Picking itself is free (public YC directory).
import { logger, schedules } from "@trigger.dev/sdk";
import { pickBatch } from "../lib/batch-picker";
import { getSettings } from "../lib/supabase";
import { researchFounder } from "./research-founder";

export const batchPicker = schedules.task({
  id: "batch-picker",
  cron: { pattern: "0 1 * * 1-5", timezone: "Asia/Kolkata" },
  machine: "micro",
  maxDuration: 120,
  run: async () => {
    const result = await pickBatch();
    if (result.status !== "picked") return { status: result.status, start: result.start };
    const s = await getSettings();
    let researching = 0;
    if (s.batch_research_enabled === true && result.newFounderIds.length) {
      await researchFounder.batchTrigger(result.newFounderIds.map((founderId) => ({ payload: { founderId } })));
      researching = result.newFounderIds.length;
    }
    logger.log("Batch picked", { start: result.start, priority: result.priority.length, cold: result.cold.length, researching });
    return { status: result.status, start: result.start, priority: result.priority.length, cold: result.cold.length, researching };
  },
});
