"use server";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { loadDesk, todayIst, settingsMap } from "@/lib/queue";
import { safe } from "@/lib/safe";
import { setFounderStatus, type StatusAction } from "@/lib/status";
import { normLinkedin, normXHandle } from "@/lib/normalize";

// The desk never sends anything. These actions only record what Abhinav did by hand.

type Snapshot = { touches: any[]; founder?: { id: string; status: string; status_reason: string | null }; replyId?: string };

async function guardOpen() {
  const s = await settingsMap(["pause_everything", "send_desk_paused"]);
  if (s.pause_everything === true || s.send_desk_paused !== false) throw new Error("The Send Desk is paused. Turn it on in Settings.");
}

async function snapshotTouches(ids: string[]) {
  const { data } = await db().from("touches").select("id,status,sent_by,sent_at,skip_reason,due_date,day,rolled_count").in("id", ids);
  return data ?? [];
}

async function log(by: string, action: string, touchId: string | null, founderId: string | null, snap: Snapshot, note?: string) {
  const { data } = await db().from("desk_log")
    .insert({ action, touch_id: touchId, founder_id: founderId, by_email: by, detail: JSON.stringify({ note, snap }) })
    .select("id").single();
  return data?.id as number;
}

function addWorkingDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
}

async function touchRow(id: string) {
  const { data } = await db().from("touches").select("id,founder_id,kind,day,due_date,status,is_test,founders(messages,first_name)").eq("id", id).single();
  if (!data) throw new Error("That action is gone.");
  return data as any;
}

export async function refresh() {
  await requireOwner();
  return loadDesk();
}

/** D: Abhinav did it. */
async function doneImpl(touchId: string) {
  const by = await requireOwner();
  await guardOpen();
  const t = await touchRow(touchId);
  const { data: f } = await db().from("founders").select("id,status,status_reason").eq("id", t.founder_id).single();
  const snap = { touches: await snapshotTouches([touchId]), founder: f as any };
  const now = new Date();
  await db().from("touches").update({ status: "sent", sent_by: "abhinav", sent_at: now.toISOString(), undo_until: new Date(now.getTime() + 30000).toISOString() }).eq("id", touchId);
  if (t.kind === "x_follow" || t.kind === "li_request") await db().from("founders").update({ status: "active" }).eq("id", t.founder_id).eq("status", "queued");
  return { logId: await log(by, "done", touchId, t.founder_id, snap) };
}

/** S then 1-4. */
async function skipImpl(touchId: string, reason: 1 | 2 | 3 | 4) {
  const by = await requireOwner();
  await guardOpen();
  const t = await touchRow(touchId);
  const sb = db();
  const today = todayIst();
  if (reason === 1 || reason === 2) {
    const snap = { touches: await snapshotTouches([touchId]) };
    const patch = reason === 1
      ? { status: "skipped", skip_reason: "profile not found" }
      : { status: "sent", sent_by: "abhinav", sent_at: new Date().toISOString(), skip_reason: "already done" };
    await sb.from("touches").update(patch).eq("id", touchId);
    return { logId: await log(by, "skip", touchId, t.founder_id, snap, patch.skip_reason) };
  }
  if (reason === 3) {
    // Skip this founder everywhere today: their LinkedIn and X actions move to the next working day.
    const { data: theirs } = await sb.from("touches").select("id").eq("founder_id", t.founder_id)
      .in("channel", ["linkedin", "x"]).in("status", ["scheduled", "ready"]).lte("due_date", today);
    const ids = (theirs ?? []).map((r) => r.id);
    const snap = { touches: await snapshotTouches(ids) };
    await sb.from("touches").update({ due_date: addWorkingDays(today, 1) }).in("id", ids);
    return { logId: await log(by, "skip", touchId, t.founder_id, snap, "skip founder today") };
  }
  // 4: wrong person. The founder goes to held.
  const { data: f } = await sb.from("founders").select("id,status,status_reason").eq("id", t.founder_id).single();
  const snap = { touches: [], founder: f as any };
  await sb.from("founders").update({ status: "held", status_reason: "wrong person (Send Desk)" }).eq("id", t.founder_id);
  return { logId: await log(by, "skip", touchId, t.founder_id, snap, "wrong person") };
}

/** N: not connected yet (LinkedIn message only). Moves to day 7, or drops it on day 7. */
async function notConnectedImpl(touchId: string) {
  const by = await requireOwner();
  await guardOpen();
  const t = await touchRow(touchId);
  if (t.kind !== "li_message") throw new Error("N only works on a LinkedIn message.");
  const snap = { touches: await snapshotTouches([touchId]) };
  if (t.day >= 7) {
    await db().from("touches").update({ status: "cancelled", skip_reason: "not connected by day 7" }).eq("id", touchId);
  } else {
    const day1 = t.founders?.messages?.li_request?.due ?? todayIst();
    await db().from("touches").update({ day: 7, due_date: addWorkingDays(day1, 6) }).eq("id", touchId);
  }
  return { logId: await log(by, "not_connected", touchId, t.founder_id, snap) };
}

/** R: they replied. Every touch for this founder stops. */
async function repliedImpl(touchId: string, channel: "linkedin" | "x") {
  const by = await requireOwner();
  const t = await touchRow(touchId);
  const sb = db();
  const { data: open } = await sb.from("touches").select("id").eq("founder_id", t.founder_id).in("status", ["scheduled", "ready"]);
  const ids = (open ?? []).map((r) => r.id);
  const { data: f } = await sb.from("founders").select("id,status,status_reason").eq("id", t.founder_id).single();
  const snap: Snapshot = { touches: await snapshotTouches(ids), founder: f as any };
  if (ids.length) await sb.from("touches").update({ status: "cancelled", skip_reason: `replied on ${channel}` }).in("id", ids);
  await sb.from("founders").update({ status: "replied", status_reason: `replied on ${channel} (Send Desk)` }).eq("id", t.founder_id);
  // The reply watcher picks this up within the hour: classifies what Abhinav pastes and writes the answer.
  const { data: r } = await sb.from("replies")
    .insert({ founder_id: t.founder_id, channel, text: null, source: "desk", is_test: !!t.is_test, handled_by_abhinav: false })
    .select("id").single();
  snap.replyId = r?.id;
  return { logId: await log(by, "replied", touchId, t.founder_id, snap), replyId: (r?.id ?? null) as string | null };
}

/** U: undo the last Done or Skip, within 30 seconds. */
async function undoImpl(logId: number) {
  const by = await requireOwner();
  const sb = db();
  const { data: row } = await sb.from("desk_log").select("id,at,action,touch_id,founder_id,detail").eq("id", logId).single();
  if (!row) throw new Error("Nothing to undo.");
  if (Date.now() - new Date(row.at).getTime() > 30000) throw new Error("Too late to undo (30 seconds).");
  const { snap } = JSON.parse(row.detail ?? "{}") as { snap: Snapshot };
  for (const t of snap.touches ?? []) {
    const { id, ...rest } = t;
    await sb.from("touches").update({ ...rest, undo_until: null }).eq("id", id);
  }
  if (snap.founder) await sb.from("founders").update({ status: snap.founder.status, status_reason: snap.founder.status_reason }).eq("id", snap.founder.id);
  if (snap.replyId) await sb.from("replies").delete().eq("id", snap.replyId).eq("source", "desk");
  await log(by, "undo", row.touch_id, row.founder_id, { touches: [] }, `undo ${row.action} #${row.id}`);
  return { ok: true };
}

export async function done(touchId: string) { return safe(() => doneImpl(touchId)); }
export async function skip(touchId: string, reason: 1 | 2 | 3 | 4) { return safe(() => skipImpl(touchId, reason)); }
export async function notConnected(touchId: string) { return safe(() => notConnectedImpl(touchId)); }
export async function replied(touchId: string, channel: "linkedin" | "x") { return safe(() => repliedImpl(touchId, channel)); }
export async function undo(logId: number) { return safe(() => undoImpl(logId)); }

// ---------------------------------------------------------------- takeover card (section 9)

/** What they said, pasted on the takeover card. The watcher classifies it and writes the answer. */
async function saveReplyTextImpl(replyId: string, text: string) {
  await requireOwner();
  const clean = text.trim().slice(0, 8000);
  if (!clean) throw new Error("Paste what they said first.");
  const { error } = await db().from("replies").update({ text: clean, processed_at: null, classification: null, suggested_answer: null })
    .eq("id", replyId).eq("source", "desk");
  if (error) throw new Error(error.message);
  return {};
}

/** Interested / Not now / Lost / Back to active (9.2 steps 4 and 5). */
async function setStatusImpl(founderId: string, action: StatusAction) {
  const by = await requireOwner();
  const r = await setFounderStatus(founderId, action, `Send Desk, ${by}`);
  return { recheck: r.recheck, restored: r.restored };
}

/** Abhinav answered: the card leaves "Reply now". */
async function markAnsweredImpl(replyId: string) {
  await requireOwner();
  await db().from("replies").update({ handled_by_abhinav: true }).eq("id", replyId);
  return {};
}

export async function saveReplyText(replyId: string, text: string) { return safe(() => saveReplyTextImpl(replyId, text)); }
export async function setStatus(founderId: string, action: StatusAction) { return safe(() => setStatusImpl(founderId, action)); }
export async function markAnswered(replyId: string) { return safe(() => markAnsweredImpl(replyId)); }

// ---------------------------------------------------------------- signals (10.1)

const WEIGHT: Record<string, "high" | "medium"> = { li_profile_view: "medium", x_follow_back: "medium", post_engaged: "high", manual: "medium" };
const DM_NOW = new Set(["x_follow_back", "post_engaged"]);

function randomSlug(base: string) {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => alphabet[b % alphabet.length]).join("");
  return `${base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "founder"}-${rand}`;
}

/**
 * "Add signal" (10.1): Abhinav pastes a LinkedIn or X profile and says what they did. Recording a
 * signal sends nothing, so it works while the desk is paused.
 * - A founder we track: a signal; if they're already in a sequence their next action moves to today.
 * - Someone new, marked as a YC founder (company slug given): a founder row at the front of the next batch.
 * - Anyone else: the warm inbound list, with a DM drafted within the hour.
 */
async function addSignalImpl(link: string, kind: string, ycSlug: string | null): Promise<{ message: string }> {
  const by = await requireOwner();
  if (!(kind in WEIGHT)) throw new Error("Pick what they did.");
  const li = normLinkedin(link);
  const x = li ? null : normXHandle(link);
  if (!li && !x) throw new Error("Paste a LinkedIn profile link (linkedin.com/in/…) or an X profile link or @handle.");
  const sb = db();
  const now = new Date().toISOString();

  const { data: found } = li
    ? await sb.from("founders").select("id,first_name,company,status,priority_at").ilike("linkedin_url", `%${li.replace(/^linkedin\.com/, "linkedin.com")}%`).limit(2)
    : await sb.from("founders").select("id,first_name,company,status,priority_at").or(`x_handle.ilike.${x},x_handle.ilike.@${x}`).limit(2);
  const founder = (found ?? [])[0] as any;

  if (founder) {
    const { data: sig } = await sb.from("signals").insert({
      founder_id: founder.id, kind, source: "manual", weight: WEIGHT[kind], detail: `Added on the Send Desk by ${by}`,
      url: li ? `https://www.${li}` : `https://x.com/${x}`, seen_at: now,
    }).select("id").single();
    const { count } = await sb.from("touches").select("id", { count: "exact", head: true })
      .eq("founder_id", founder.id).eq("status", "sent").eq("is_test", false);
    if ((count ?? 0) > 0) {
      const { data: moved } = await sb.rpc("signal_pull_forward", { p_founder: founder.id, p_today: todayIst(), p_dm: DM_NOW.has(kind) });
      if (sig) await sb.from("signals").update({ applied_at: now }).eq("id", sig.id);
      return { message: Number(moved ?? 0) > 0
        ? `${founder.first_name} (${founder.company}) is warm. Their next action is on today's desk.`
        : `${founder.first_name} (${founder.company}) is warm. Nothing of theirs was left to move up.` };
    }
    if (!founder.priority_at) await sb.from("founders").update({ priority_at: now }).eq("id", founder.id);
    if (sig) await sb.from("signals").update({ applied_at: now }).eq("id", sig.id);
    return { message: `${founder.first_name} (${founder.company}) isn't contacted yet: they go to the front of the next batch.` };
  }

  // Not a founder we track. Never anyone on the do-not-contact list.
  const { data: dnc } = await sb.from("do_not_contact").select("id").neq("scope", "none").or(li ? `linkedin_url.eq.${li}` : `x_handle.eq.${x}`).limit(1);
  if (dnc?.length) throw new Error("They're on the do-not-contact list. Nothing recorded.");

  const slug = (ycSlug ?? "").trim().toLowerCase().replace(/^https?:\/\/(www\.)?ycombinator\.com\/companies\//, "").replace(/[^a-z0-9-]/g, "");
  if (slug) {
    const { data: same } = await sb.from("founders").select("id,company,status").eq("yc_company_slug", slug).limit(1);
    if (same?.length) throw new Error(`We already track that company (${same[0].company}, ${same[0].status}). One founder per company.`);
    const { data: f, error } = await sb.from("founders").insert({
      slug: randomSlug(slug), first_name: "(pending)", company: slug, yc_company_slug: slug, status: "queued",
      linkedin_url: li ? `https://www.${li}` : null, x_handle: x, priority_at: now,
      research: { pick: { picked_for: "signal", signal: kind, added_by: by } },
    }).select("id").single();
    if (error || !f) throw new Error("Couldn't add them. Check the YC company link.");
    await sb.from("signals").insert({ founder_id: f.id, kind, source: "manual", weight: WEIGHT[kind], applied_at: now, seen_at: now,
      url: li ? `https://www.${li}` : `https://x.com/${x}`, detail: `Added on the Send Desk by ${by}` });
    await sb.from("warm_inbound").upsert({
      platform: li ? "linkedin" : "x", handle: li ?? x!, url: li ? `https://www.${li}` : `https://x.com/${x}`,
      signal_kind: kind, weight: WEIGHT[kind], source: "manual", status: "moved_to_batch", yc_company_slug: slug, founder_id: f.id, seen_at: now,
    }, { onConflict: "platform,handle" });
    return { message: "Added to the front of the next batch. The agent researches them with that batch." };
  }

  await sb.from("warm_inbound").upsert({
    platform: li ? "linkedin" : "x", handle: li ?? x!, url: li ? `https://www.${li}` : `https://x.com/${x}`,
    signal_kind: kind, weight: WEIGHT[kind], source: "manual", status: "open", seen_at: now,
  }, { onConflict: "platform,handle" });
  return { message: "Added to Warm inbound. A short DM for them is drafted within the hour." };
}

async function warmSetImpl(id: string, status: "done" | "dismissed") {
  await requireOwner();
  if (status === "done") await guardOpen();
  await db().from("warm_inbound").update({ status }).eq("id", id);
  return loadDesk();
}

export async function addSignal(link: string, kind: string, ycSlug: string | null) { return safe(() => addSignalImpl(link, kind, ycSlug)); }
export async function warmDone(id: string) { return safe(() => warmSetImpl(id, "done")); }
export async function warmDismiss(id: string) { return safe(() => warmSetImpl(id, "dismissed")); }
