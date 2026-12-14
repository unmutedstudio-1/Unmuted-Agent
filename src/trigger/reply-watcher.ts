// Every 2 minutes (spec 9.1): read the mailboxes, finish replies marked on the Send Desk, and send
// any alert whose quiet-hours hold has ended. Runs even when outreach is paused: a reply must
// always stop the sequence.
import { schedules } from "@trigger.dev/sdk";
import { mailboxes, pollAll } from "../lib/gmail";
import { processDeskReplies } from "../lib/replies";
import { flushHeld } from "../lib/telegram";

export const replyWatcher = schedules.task({
  id: "reply-watcher",
  cron: { pattern: "*/2 * * * *", timezone: "Asia/Kolkata" },
  maxDuration: 110,
  run: async () => {
    const gmail = mailboxes().length ? await pollAll() : "no mailbox connected yet";
    const desk = await processDeskReplies();
    const flushed = await flushHeld();
    return { gmail, deskReplies: desk, alertsFlushed: flushed };
  },
});
