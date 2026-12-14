// Loaded before every task run. A task that fails after all its retries sends one quiet
// "problem" alert (9.3), at most once per task per day.
import { tasks } from "@trigger.dev/sdk";
import { todayIst } from "../lib/dates";
import { alert } from "../lib/telegram";

tasks.onFailure(async ({ ctx, error }) => {
  const message = error instanceof Error ? error.message : String(error);
  try {
    await alert({
      kind: "problem",
      dedupeKey: `fail:${ctx.task.id}:${todayIst()}`,
      text: `⚠️ Problem: the "${ctx.task.id}" job failed\n${message.slice(0, 400)}\nRun: https://cloud.trigger.dev/runs/${ctx.run.id}`,
    });
  } catch {
    // Telegram itself being down must never hide the original failure.
  }
});
