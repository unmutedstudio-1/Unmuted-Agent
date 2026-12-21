// Sends one due post, and catches up posts the daily poster missed (Trigger.dev crashed mid-day on
// Dec 18 and three X posts silently never went out). Two jobs can look at the same post, so each post is
// claimed first (attempts 0 to 1 in one database step): a post can never go out twice.
import { getSettings, selectRows, updateRows } from "../supabase";
import { alert } from "../telegram";
import { postToLinkedIn, postToX, postUrl } from "./post";

export const postingOn = (s: Record<string, unknown>) => s.pause_everything !== true && s.content_paused === false && s.content_posting === true;

const MIN = 60_000;
const GRACE_MIN = 20;            // the daily poster gets this long before the hourly check steps in
const LATE_LIMIT_MIN = 4 * 60;   // later than this a post is skipped, not sent
const ALERT_WINDOW_MIN = 48 * 60; // older misses are closed without an alert

export type Missed = "wait" | "post" | "skip" | "unsure";
/** What to do with a post that is still "scheduled". `attempts` above 0 means a run stopped while sending it. */
export function missedAction(p: { slot_at: string; attempts: number }, now = Date.now()): Missed {
  const late = (now - Date.parse(p.slot_at)) / MIN;
  if (late < GRACE_MIN) return "wait";
  if (Number(p.attempts) > 0) return "unsure";
  return late <= LATE_LIMIT_MIN ? "post" : "skip";
}

const name = (platform: string) => (platform === "x" ? "X" : "LinkedIn");
const slotIst = (at: string) => new Date(at).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Claims a scheduled post and sends it. Null when someone else has it, it was killed, or it failed. */
export async function sendPost(id: string): Promise<string | null> {
  const row = (await updateRows("content_posts", `id=eq.${id}&status=eq.scheduled&attempts=eq.0`, { attempts: 1 }))[0] as any;
  if (!row) return null;
  let postId: string;
  try {
    postId = row.platform === "x" ? await postToX(row.text) : await postToLinkedIn(row.text);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await updateRows("content_posts", `id=eq.${id}`, { status: "failed", post_error: msg });
    await alert({ kind: "problem", dedupeKey: `post-failed:${id}`, text: `⚠️ A ${name(row.platform)} post didn't go out.\n${msg}` });
    return null;
  }
  await updateRows("content_posts", `id=eq.${id}`, { status: "posted", external_post_id: postId, posted_at: new Date().toISOString() });
  return postUrl(row.platform, postId);
}

/** Hourly: posts whose time passed but which never went out. */
export async function catchUpPosts(now = Date.now()): Promise<{ posted: number; skipped: number; unsure: number }> {
  const out = { posted: 0, skipped: 0, unsure: 0 };
  if (!postingOn(await getSettings())) return out;
  const before = encodeURIComponent(new Date(now - GRACE_MIN * MIN).toISOString());
  const rows = (await selectRows("content_posts",
    `select=id,platform,slot_at,attempts&origin=eq.agent&is_test=eq.false&status=eq.scheduled&slot_at=lt.${before}&order=slot_at.asc&limit=20`)) as any[];
  let sentX = false;
  for (const p of rows) {
    const act = missedAction(p, now);
    const recent = now - Date.parse(p.slot_at) < ALERT_WINDOW_MIN * MIN;
    if (act === "post") {
      // One late X post an hour, so a catch-up never dumps several at once.
      if (p.platform === "x" && sentX) continue;
      if (await sendPost(p.id)) out.posted++;
      if (p.platform === "x") sentX = true;
    } else if (act === "skip") {
      const done = await updateRows("content_posts", `id=eq.${p.id}&status=eq.scheduled&attempts=eq.0`, { status: "skipped", post_error: "missed its time by more than 4 hours" });
      if (!done.length) continue;
      out.skipped++;
      if (recent) await alert({ kind: "problem", dedupeKey: `post-missed:${p.id}`, text: `⚠️ The ${name(p.platform)} post for ${slotIst(p.slot_at)} IST was missed and is too late to send now. It's skipped; the next ones carry on.` });
    } else if (act === "unsure") {
      await updateRows("content_posts", `id=eq.${p.id}&status=eq.scheduled`, { status: "failed", post_error: "the run stopped while sending it, so it may or may not be live" });
      out.unsure++;
      await alert({ kind: "problem", dedupeKey: `post-unsure:${p.id}`, text: `⚠️ The ${name(p.platform)} post for ${slotIst(p.slot_at)} IST stopped halfway. It may or may not be live, so I won't send it again. Check your ${name(p.platform)} profile.` });
    }
  }
  return out;
}
