// Reply watcher (spec 9.1): read the mailboxes, finish replies marked on the Send Desk, and send any
// alert whose quiet-hours hold has ended. Also turns plan page visits and notification emails into
// signals (10.1) and acts on them. Runs even when outreach is paused: a reply must always stop the sequence.
//
// Cost rule (Abhinav, Dec 14): all Trigger.dev usage stays under $5 a month, so this runs once an hour
// on the smallest machine: about 720 runs a month. Emails to one founder are days apart, so an hour is
// still well before the next touch.
import { schedules } from "@trigger.dev/sdk";
import { bounceCheck } from "../lib/email-sender";
import { pollAll, sources } from "../lib/gmail";
import { processDeskReplies } from "../lib/replies";
import { planOpens } from "../lib/plan-opens";
import { applySignals } from "../lib/signals";
import { flushHeld } from "../lib/telegram";
import { catchUpPosts } from "../lib/content/poster";
import { startLoopJobs } from "./loop";
import { pollPilotReplies, runPilotEmails } from "../lib/pilot-emails";

export const replyWatcher = schedules.task({
  id: "reply-watcher",
  cron: { pattern: "0 * * * *", timezone: "Asia/Kolkata" },
  machine: "micro",
  maxDuration: 240,
  run: async (payload) => {
    // The weekly loop's posting and Friday writing. First, so nothing below can hold it up.
    const loop = await startLoopJobs(payload.timestamp).catch((e) => `error: ${(e as Error).message}`);
    const gmail = (await sources()).length ? await pollAll() : "no mailbox connected yet";
    // A bounce found just now can pause its mailbox before the next send (10.5).
    const paused = (await sources()).some((x) => x.role === "sending") ? await bounceCheck() : [];
    const desk = await processDeskReplies();
    // Plan page visits: warm signals, email 3 moves up, 3 visits in a day alerts (10.1 to 10.3).
    const plan = await planOpens();
    // Every new signal: next action to today, or front of the next batch; scores; warm inbound DMs.
    const signals = await applySignals();
    // Posts the daily poster missed, for example after a crash.
    const posts = await catchUpPosts().catch((e) => `error: ${(e as Error).message}`);
    // Paying founders: their replies first, then any email that is due.
    const pilotReplies = await pollPilotReplies().catch((e) => `error: ${(e as Error).message}`);
    const pilotMail = await runPilotEmails().catch((e) => `error: ${(e as Error).message}`);
    const flushed = await flushHeld();
    return { loop, gmail, autoPaused: paused, deskReplies: desk, planOpens: plan, signals, posts, pilotReplies, pilotMail, alertsFlushed: flushed };
  },
});
