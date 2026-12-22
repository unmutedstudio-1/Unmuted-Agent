// Sends approved loop posts to X and LinkedIn at their times. Instagram is posted by hand.
// Four locks, all checked again in the last second: the loop's own switch, nothing paused, the old daily
// engine off (so posts can't double up), and this exact post still approved. Claiming is one database step,
// so a post can never go out twice.
import { checkWords, LATE_MIN } from "../../../web/lib/loop-rules";
import { postToLinkedIn, postToX, postUrl, type Picture } from "../content/post";
import { postingOn } from "../content/poster";
import { env, getSettings, selectRows, updateRows } from "../supabase";
import { alert } from "../telegram";

const name = (p: string) => (p === "x" ? "X" : "LinkedIn");

/** Why the loop can't post right now, or null. */
export function loopBlocked(s: Record<string, unknown>): string | null {
  if (s.loop_posting_on !== true) return "loop posting is off";
  if (s.pause_everything === true) return "everything is paused";
  if (postingOn(s)) return "the old daily posting is on, so posts could double up";
  return null;
}

async function picture(url: string): Promise<Picture> {
  if (!url.startsWith(`${env("SUPABASE_URL")}/storage/v1/object/public/loop-pictures/`)) throw new Error("The picture isn't one uploaded in the app.");
  const r = await fetch(url);
  const type = r.headers.get("content-type")?.split(";")[0] ?? "";
  if (!r.ok || !/^image\/(png|jpeg)$/.test(type)) throw new Error("Couldn't load the picture.");
  return { bytes: new Uint8Array(await r.arrayBuffer()), type };
}

export async function sendLoopPost(id: string, now = Date.now()): Promise<{ url?: string; why?: string }> {
  const blocked = loopBlocked(await getSettings());
  if (blocked) return { why: blocked };
  const it = ((await selectRows("loop_items", `select=*&id=eq.${id}`)) as any[])[0];
  if (!it || it.platform === "instagram" || it.format === "article") return { why: "not one to post" };
  if (it.status !== "approved" || it.work) return { why: "not approved" };
  if (it.post_state) return { why: `already ${it.post_state}` };
  const late = (now - Date.parse(it.slot_at)) / 60_000;
  if (late < -1) return { why: "not time yet" };
  if (late > LATE_MIN) {
    await updateRows("loop_items", `id=eq.${id}&post_state=is.null`, { post_state: "skipped", post_error: "It missed its time by more than an hour." });
    return { why: "too late" };
  }
  if (checkWords(it).mustFix.length) return { why: "it breaks a rule" };
  try {
    // The picture is fetched before the claim, so a broken one can still be fixed and sent.
    const pic = it.image_url ? await picture(it.image_url) : undefined;
    const mine = await updateRows("loop_items", `id=eq.${id}&status=eq.approved&work=is.null&post_state=is.null&updated_at=eq.${encodeURIComponent(it.updated_at)}`, { post_state: "sending" });
    if (!mine.length) return { why: "it changed just now" };
    const ext = it.platform === "x" ? await postToX(it.body, pic) : await postToLinkedIn(it.body, pic);
    await updateRows("loop_items", `id=eq.${id}`, { post_state: "posted", external_id: ext, posted_at: new Date().toISOString(), post_error: null });
    return { url: postUrl(it.platform, ext) };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await updateRows("loop_items", `id=eq.${id}`, { post_state: "failed", post_error: msg });
    await alert({ kind: "problem", dedupeKey: `loop-failed:${id}`, text: `⚠️ A ${name(it.platform)} post didn't go out.\n${msg}` }).catch(() => undefined);
    return { why: msg };
  }
}

/** Today's X and LinkedIn posts, in order. Read again at each time, so a late yes still counts. */
export const dayPosts = async (day: string) => (await selectRows("loop_items", `select=id,slot_at,status,post_state&day=eq.${day}&platform=in.(x,linkedin)&format=neq.article&order=slot_at.asc`)) as any[];

/** A post that was halfway out when a run died may be live, so it's never sent again. */
export async function closeHalfSent(day: string) {
  const rows = await updateRows("loop_items", `post_state=eq.sending&day=lt.${day}`, { post_state: "failed", post_error: "The run stopped while sending it, so it may be live. Check your profile." });
  for (const r of rows as any[]) await alert({ kind: "problem", dedupeKey: `loop-half:${r.id}`, text: `⚠️ A ${name(r.platform)} post stopped halfway. It may be live, so I won't send it again. Check your profile.` }).catch(() => undefined);
}
