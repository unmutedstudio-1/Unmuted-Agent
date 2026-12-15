import { logger, task } from "@trigger.dev/sdk";
import { runFounder } from "../pipeline/founder";
import { pickReplacement } from "../lib/batch-picker";
import { getSettings, selectRows } from "../lib/supabase";

// Spec section 6 for one founder: research, write, self-check. Writes to the founders
// table only. Sends nothing and schedules no touches.
export const researchFounder = task({
  id: "research-founder",
  maxDuration: 900,
  retry: { maxAttempts: 1 }, // a retry would pay for research twice; failures are logged instead
  // writeOnly: reuse the saved research and pay for writing and the self-check only.
  run: async (payload: { founderId: string; writeOnly?: boolean }, { ctx }) => {
    const result = await runFounder(payload.founderId, ctx.run.id, { writeOnly: !!payload.writeOnly });
    logger.log("Founder done", { status: result.status, reason: result.reason, costUsd: result.costUsd });

    // 6.1: a held founder in a picked batch is replaced so the batch stays at 20 (only while
    // automatic research is on; the replacement is researched the same way).
    if (!payload.writeOnly && ["held", "do_not_contact"].includes(result.status)) {
      const [f] = (await selectRows("founders", `select=batch_id&id=eq.${payload.founderId}`)) as any[];
      const s = await getSettings();
      if (f?.batch_id && s.batch_research_enabled === true) {
        const next = await pickReplacement(String(f.batch_id));
        if (next) {
          await researchFounder.trigger({ founderId: next });
          logger.log("Replacement picked", { founderId: next });
        }
      }
    }
    return result;
  },
});
