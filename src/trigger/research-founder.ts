import { logger, task } from "@trigger.dev/sdk";
import { runFounder } from "../pipeline/founder";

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
    return result;
  },
});
