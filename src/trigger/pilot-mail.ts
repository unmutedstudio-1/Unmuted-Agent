// Pilot emails straight after a payment, booking or refund. Started by the site's /api/pilot-paid, so it has
// no schedule of its own (the free plan's 10 are used). If that call ever fails, reply-watcher does the same
// work within the hour.
import { task } from "@trigger.dev/sdk";
import { runPilotEmails } from "../lib/pilot-emails";

export const pilotMail = task({
  id: "pilot-mail",
  machine: "micro",
  queue: { concurrencyLimit: 1 },
  retry: { maxAttempts: 1 },
  maxDuration: 120,
  run: async () => runPilotEmails(),
});
