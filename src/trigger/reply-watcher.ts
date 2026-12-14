// Reply watcher (spec 9.1): read the mailboxes, finish replies marked on the Send Desk, and send any
// alert whose quiet-hours hold has ended. Runs even when outreach is paused: a reply must always stop
// the sequence.
//
// Cost rule (Abhinav, Dec 14): all Trigger.dev usage stays under $5 a month, so this runs once an hour
// on the smallest machine: about 720 runs a month. Emails to one founder are days apart, so an hour is
// still well before the next touch.
import { schedules } from "@trigger.dev/sdk";
import { mailboxes, pollAll } from "../lib/gmail";
import { processDeskReplies } from "../lib/replies";
import { flushHeld } from "../lib/telegram";

export const replyWatcher = schedules.task({
  id: "reply-watcher",
  cron: { pattern: "0 * * * *", timezone: "Asia/Kolkata" },
  machine: "micro",
  maxDuration: 240,
  run: async () => {
    const gmail = mailboxes().length ? await pollAll() : "no mailbox connected yet";
    const desk = await processDeskReplies();
    const flushed = await flushHeld();
    return { gmail, deskReplies: desk, alertsFlushed: flushed };
  },
});
