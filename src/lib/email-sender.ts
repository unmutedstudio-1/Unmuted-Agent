// Email sender and deliverability guard (spec 10.5 and 11).
//
// - Plain text only, no tracking, List-Unsubscribe mailto on every email (mime.ts).
// - Email goes only to addresses treg called valid, or gave no verdict on (checks.ts EMAIL_SENDABLE).
// - Emails 2 and 3 go from the same mailbox as email 1, in the same Gmail thread.
// - Sent 7 to 9 AM in the founder's time zone, 2 to 6 minutes apart per mailbox.
// - Per-mailbox caps and the 5/8/12/15 warmup ramp apply to email 1; follow-ups always go first.
// - Auto-pause: bounces over 2% a day or 3% over 7 days pause that mailbox; a Postmaster Tools spam
//   rate at or above 0.1%, or a seed email in spam, pauses every mailbox. Telegram says why.
// - Never sends from influensal.com, in any field (database check, and mime.ts refuses).

import { addDays, todayIst, weekday, type Ymd } from "./dates";
import { EMAIL_SENDABLE, emailBlocked } from "./checks";
import { gmailApi, POSTMASTER_SCOPE, refreshedToken, workspaceToken } from "./google";
import { buildRaw } from "./mime";
import { normEmail } from "./normalize";
import { toMail } from "./gmail";
import { processReply } from "./replies";
import { getSettings, inList, insertIgnore, insertRows, selectRows, updateRows } from "./supabase";
import { alert } from "./telegram";
import { assignArms, ELEMENT_KIND, runningExperiment, winningVariants, withVariants, type Arm, type Experiment } from "./experiments";

export const EMAIL_KINDS = ["email_1", "email_2", "email_3"] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];
const IN_SEQUENCE = ["queued", "active"];
const DEFAULT_TZ = "America/Los_Angeles";

// ---------------------------------------------------------------- time zones

function parts(at: Date, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour"), min: g("minute"), s: g("second") };
}

/** The calendar date at `at` in `tz`. */
export function localYmd(at: Date, tz: string): Ymd {
  const x = parts(at, tz);
  return `${x.y}-${String(x.m).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`;
}

/** The instant that is `hhmm` on `ymd` in `tz` (daylight saving handled). */
export function zonedInstant(ymd: Ymd, hhmm: string, tz: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const x = parts(new Date(guess), tz);
    const offset = Date.UTC(x.y, x.m - 1, x.d, x.h, x.min, x.s) - guess;
    guess = wall - offset;
  }
  return new Date(guess);
}

const istStart = (d: Ymd) => `${d}T00:00:00+05:30`;
const isWeekend = (d: Ymd) => [0, 6].includes(weekday(d));
function workingDaysBetween(from: Ymd, to: Ymd): number {
  let n = 0;
  for (let d = from; d < to; d = addDays(d, 1)) if (!isWeekend(d)) n++;
  return n;
}

// ---------------------------------------------------------------- mailboxes and caps

export type Box = {
  address: string; domain: string; from_name: string; daily_cap: number; cold_start: Ymd | null;
  paused: boolean; auto_paused: boolean; paused_reason: string | null;
};

export async function loadBoxes(): Promise<Box[]> {
  return (await selectRows("mailboxes", "select=address,domain,from_name,daily_cap,cold_start,paused,auto_paused,paused_reason&order=address")) as unknown as Box[];
}
export const boxActive = (b: Box) => !b.paused && !b.auto_paused;

/** Email 1s a mailbox may send today: the warmup ramp (5, 8, 12, 15 over two weeks from its first
 *  cold email), never above the mailbox's own cap from Settings. */
export function coldCap(b: Box, today: Ymd, ramp: number[]): number {
  if (!b.cold_start) return Math.min(b.daily_cap, ramp[0] ?? 5);
  const wd = workingDaysBetween(b.cold_start, today);
  if (wd >= 10) return b.daily_cap;
  return Math.min(b.daily_cap, ramp[Math.min(ramp.length - 1, Math.floor((wd * ramp.length) / 10))]);
}

async function sentToday(today: Ymd): Promise<{ cold: Record<string, number>; total: number }> {
  const rows = await selectRows("email_log", `select=mailbox,kind&is_test=eq.false&error=is.null&kind=eq.email_1&at=gte.${encodeURIComponent(istStart(today))}`);
  const cold: Record<string, number> = {};
  for (const r of rows) cold[String(r.mailbox)] = (cold[String(r.mailbox)] ?? 0) + 1;
  return { cold, total: rows.length };
}

// ---------------------------------------------------------------- touches from messages

/** Email touches for every founder in sequence, from their written messages (like the desk queue).
 *  The running test (10.4) gives each founder version A or B of its element; finished tests apply
 *  their winning wording. Email 1 touches made before the test started join it while still unsent. */
export async function syncEmailTouches(): Promise<number> {
  const founders = (await selectRows("founders", `select=id,company,founder_group,messages&status=in.${inList(IN_SEQUENCE)}&messages=not.is.null`)) as any[];
  const exp = await runningExperiment();
  const won = await winningVariants();
  const testsEmail1 = exp && ELEMENT_KIND[exp.element] === "email_1" ? exp : null;

  // Founders who still need a version: no email 1 touch yet, or an unsent one from before the test.
  let arms = new Map<string, Arm>();
  let joining: any[] = [];
  if (testsEmail1 && founders.length) {
    const existing = (await selectRows("touches",
      `select=id,founder_id,status,experiment_id,is_test&kind=eq.email_1&founder_id=in.${inList(founders.map((f) => f.id))}`)) as any[];
    const has = new Set(existing.map((t) => String(t.founder_id)));
    joining = existing.filter((t) => t.status === "scheduled" && !t.experiment_id && !t.is_test);
    const need = founders.filter((f) => f.messages?.email_1 && !f.messages.email_1.skip &&
      (!has.has(f.id) || joining.some((t) => String(t.founder_id) === f.id)));
    arms = await assignArms(testsEmail1, need.map((f) => ({ id: f.id, group: f.founder_group })));
  }

  const rows: Record<string, unknown>[] = [];
  for (const f of founders) {
    for (const kind of EMAIL_KINDS) {
      const m = f.messages?.[kind];
      if (!m || m.skip || !m.due || !m.day || !m.body) continue;
      const arm = kind === "email_1" ? arms.get(f.id) ?? null : null;
      rows.push({
        founder_id: f.id, day: m.day, channel: "email", kind, due_date: m.due,
        text: withVariants(m.body, f.company, null, kind, won.filter((w) => w.element !== "email_1_subject"), testsEmail1?.element === "email_1_cta" ? testsEmail1 : null, arm),
        subject: kind === "email_1" ? subjectFor(f, won, testsEmail1, arm) : null, status: "scheduled",
        ...(arm && testsEmail1 ? { experiment_id: testsEmail1.id, arm } : {}),
      });
    }
  }
  const created = (await insertIgnore("touches", rows, "founder_id,kind,day")).length;

  // Unsent email 1 touches from before the test join it now, with their version's text.
  for (const t of joining) {
    const f = founders.find((x) => x.id === String(t.founder_id));
    const arm = arms.get(String(t.founder_id));
    if (!f || !arm || !testsEmail1) continue;
    const m = f.messages.email_1;
    await updateRows("touches", `id=eq.${t.id}&status=eq.scheduled`, {
      experiment_id: testsEmail1.id, arm, subject: subjectFor(f, won, testsEmail1, arm),
      text: withVariants(m.body, f.company, null, "email_1", won.filter((w) => w.element !== "email_1_subject"), testsEmail1.element === "email_1_cta" ? testsEmail1 : null, arm),
    });
  }
  for (const [id, arm] of arms) await updateRows("founders", `id=eq.${id}`, { experiment_arm: arm });
  return created;
}

/** Email 1's subject: B if B won the subject test, or if this founder has B in the running subject test. */
function subjectFor(f: any, won: Experiment[], running: Experiment | null, arm: Arm | null): string | null {
  const m = f.messages?.email_1;
  if (!m) return null;
  const bWon = won.some((w) => w.element === "email_1_subject");
  if (bWon) return m.subject_b ?? m.subject ?? null;
  if (running?.element === "email_1_subject" && arm === "b") return m.subject_b ?? m.subject ?? null;
  return m.subject ?? null;
}

// ---------------------------------------------------------------- composing

export type Founder = {
  id: string; first_name: string | null; company: string; email: string | null; email_status: string | null;
  timezone: string | null; status: string;
};
type SentTouch = { kind: EmailKind; from_mailbox: string | null; gmail_thread_id: string | null; rfc_message_id: string | null; subject: string | null; sent_at: string | null };

export type Planned = {
  touchId: string; founderId: string; kind: EmailKind; mailbox: string; fromName: string; to: string;
  sendAt: Date; subject: string; body: string; threadId: string | null; inReplyTo: string | null; references: string[];
  label: string;
};

/** Subject and threading for an email, from the emails already sent to this founder. */
export function threading(kind: EmailKind, subject1: string | null, sent: SentTouch[]) {
  if (kind === "email_1") return { subject: subject1 ?? "", threadId: null, inReplyTo: null, references: [] as string[] };
  const first = sent.find((s) => s.kind === "email_1");
  const prev = sent.find((s) => s.kind === (kind === "email_2" ? "email_1" : "email_2")) ?? first;
  const refs = EMAIL_KINDS.filter((k) => k < kind).map((k) => sent.find((s) => s.kind === k)?.rfc_message_id).filter(Boolean) as string[];
  const base = (first?.subject ?? "").replace(/^re:\s*/i, "");
  return { subject: `Re: ${base}`, threadId: first?.gmail_thread_id ?? null, inReplyTo: prev?.rfc_message_id ?? null, references: refs };
}

// ---------------------------------------------------------------- planning the day

export type PlanResult = { planned: Planned[]; waiting: { touchId: string; label: string; why: string }[]; skipped: { touchId: string; label: string; why: string }[] };

/** Everything to send in the next ~23 hours, with send times. Changes nothing except marking touches
 *  that can never go out (no usable address, blocked) as skipped. */
export async function planDay(now = new Date(), opts: { dryRun?: boolean; assumeOpener?: boolean } = {}): Promise<PlanResult> {
  const s = await getSettings();
  const today = todayIst(now);
  const win = (s.email_local_window ?? { start: "07:00", end: "09:00" }) as { start: string; end: string };
  const gap = (s.email_gap_minutes ?? { min: 2, max: 6 }) as { min: number; max: number };
  const ramp = (s.mailbox_warmup_ramp ?? [5, 8, 12, 15]) as number[];
  const totalCap = Number(s.email_total_daily_full ?? 60);
  const pause = s.no_cold_email_window as { start: Ymd; end: Ymd; resume: Ymd } | undefined;
  // The next day's run starts at 10:00 IST; this one plans nothing past 09:30 IST tomorrow.
  const horizon = new Date(`${addDays(today, 1)}T09:30:00+05:30`);

  const out: PlanResult = { planned: [], waiting: [], skipped: [] };
  const touches = (await selectRows("touches",
    `select=id,founder_id,kind,day,due_date,text,subject&channel=eq.email&status=eq.scheduled&is_test=eq.false&due_date=lte.${addDays(today, 1)}&order=due_date,day`)) as any[];
  if (!touches.length) return out;

  const ids = [...new Set(touches.map((t) => String(t.founder_id)))];
  const founders = new Map(((await selectRows("founders",
    `select=id,first_name,company,email,email_status,timezone,status&id=in.(${ids.join(",")})`)) as unknown as Founder[]).map((f) => [f.id, f]));
  const sentRows = (await selectRows("touches",
    `select=founder_id,kind,from_mailbox,gmail_thread_id,rfc_message_id,subject,sent_at&channel=eq.email&status=eq.sent&founder_id=in.(${ids.join(",")})`)) as any[];
  const boxes = await loadBoxes();
  const byAddr = new Map(boxes.map((b) => [b.address, b]));
  const already = await sentToday(today);
  const coldLeft = new Map(boxes.filter(boxActive).map((b) => [b.address, coldCap(b, today, ramp) - (already.cold[b.address] ?? 0)]));
  let totalLeft = totalCap - already.total;

  type Cand = { t: any; f: Founder; label: string; day: Ymd; start: Date; end: Date; box?: Box; sent: SentTouch[] };
  const cands: Cand[] = [];

  for (const t of touches) {
    const f = founders.get(String(t.founder_id));
    const label = `${t.kind} to ${f?.first_name ?? "?"} (${f?.company ?? "?"})`;
    const skip = async (why: string) => {
      out.skipped.push({ touchId: t.id, label, why });
      if (!opts.dryRun) await updateRows("touches", `id=eq.${t.id}&status=eq.scheduled`, { status: "skipped", skip_reason: why.slice(0, 120) });
    };
    if (!f || !IN_SEQUENCE.includes(f.status)) { out.waiting.push({ touchId: t.id, label, why: `founder is ${f?.status ?? "missing"}` }); continue; }
    if (!f.email || !EMAIL_SENDABLE.includes(f.email_status ?? "")) { await skip(`no usable email (${f.email_status ?? "none"})`); continue; }
    const blocked = await emailBlocked(f.email);
    if (blocked) { await skip(blocked); continue; }

    const tz = f.timezone || DEFAULT_TZ;
    let day: Ymd = t.due_date > localYmd(now, tz) ? t.due_date : localYmd(now, tz);
    for (let i = 0; i < 10; i++) {
      const late = now.getTime() > zonedInstant(day, win.end, tz).getTime() - 10 * 60_000;
      if (!late && !isWeekend(day)) break;
      day = addDays(day, 1);
    }
    const start = zonedInstant(day, win.start, tz), end = zonedInstant(day, win.end, tz);
    if (start >= horizon) { out.waiting.push({ touchId: t.id, label, why: `goes in a later run (${day} 7 AM local)` }); continue; }
    if (pause && today >= pause.start && today <= pause.end) { out.waiting.push({ touchId: t.id, label, why: "holiday pause: no cold email" }); continue; }

    const sent = sentRows.filter((r) => String(r.founder_id) === f.id) as SentTouch[];
    if (sent.some((r) => r.sent_at && localYmd(new Date(r.sent_at), tz) >= day)) { out.waiting.push({ touchId: t.id, label, why: "already emailed them that day" }); continue; }
    if (t.kind !== "email_1") {
      const prevKind = t.kind === "email_2" ? "email_1" : "email_2";
      const prev = sent.find((r) => r.kind === prevKind);
      if (!prev) { out.waiting.push({ touchId: t.id, label, why: `${prevKind} not sent yet` }); continue; }
      const box = byAddr.get(prev.from_mailbox ?? "");
      if (!box || !boxActive(box)) { out.waiting.push({ touchId: t.id, label, why: `its mailbox ${prev.from_mailbox} is paused` }); continue; }
      cands.push({ t, f, label, day, start, end, box, sent });
    } else {
      if (s.email1_opener !== "media_team" && !opts.assumeOpener) { out.waiting.push({ touchId: t.id, label, why: "email 1 opener isn't set in Settings" }); continue; }
      cands.push({ t, f, label, day, start, end, sent });
    }
  }

  // Caps: follow-ups always go; email 1s take what's left, oldest due first, from the emptiest mailbox.
  for (const c of cands.filter((x) => x.t.kind === "email_1").sort((a, b) => String(a.t.due_date).localeCompare(String(b.t.due_date)))) {
    const best = [...coldLeft.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0];
    if (!best || totalLeft <= 0) { out.waiting.push({ touchId: c.t.id, label: c.label, why: best ? "60-a-day total reached" : "every mailbox is at today's cap or paused" }); c.box = undefined; continue; }
    c.box = byAddr.get(best[0]);
    coldLeft.set(best[0], best[1] - 1);
    totalLeft--;
  }

  // Send times: inside each founder's window, 2 to 6 random minutes apart per mailbox, follow-ups first.
  const lastAt = new Map<string, number>();
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const ordered = cands.filter((c) => c.box).sort((a, b) => a.start.getTime() - b.start.getTime() || (a.t.kind === "email_1" ? 1 : 0) - (b.t.kind === "email_1" ? 1 : 0));
  for (const c of ordered) {
    const box = c.box!;
    const earliest = Math.max(c.start.getTime() + rnd(0, 5) * 60_000, now.getTime() + 60_000);
    const at = Math.max(earliest, (lastAt.get(box.address) ?? 0) + rnd(gap.min, gap.max) * 60_000);
    if (at > c.end.getTime()) { out.waiting.push({ touchId: c.t.id, label: c.label, why: "send window full: tomorrow" }); continue; }
    lastAt.set(box.address, at);
    const th = threading(c.t.kind, c.t.subject, c.sent);
    out.planned.push({
      touchId: c.t.id, founderId: c.f.id, kind: c.t.kind, mailbox: box.address, fromName: box.from_name || "Abhinav",
      to: c.f.email!, sendAt: new Date(at), subject: th.subject, body: String(c.t.text), threadId: th.threadId,
      inReplyTo: th.inReplyTo, references: th.references, label: c.label,
    });
  }
  out.planned.sort((a, b) => a.sendAt.getTime() - b.sendAt.getTime());
  return out;
}

// ---------------------------------------------------------------- sending one

const PLAN_LINK = /https:\/\/unmutedstudio\.com\/plan\/[a-z0-9-]+/i;

/** Did the founder answer in this thread? Any message there not from our mailbox is processed as a
 *  reply right now (so the follow-up never goes), even before the hourly watcher sees it. */
async function repliedInThread(token: string, mailbox: string, threadId: string, founderId: string): Promise<boolean> {
  const th = await gmailApi(token, `threads/${threadId}?format=full`);
  let stop = false;
  for (const m of th.messages ?? []) {
    const mail = toMail(m);
    const from = normEmail((mail.from.match(/<([^>]+)>/)?.[1] ?? mail.from).trim());
    if (from === normEmail(mailbox)) continue;
    // Already-processed messages come back as duplicates with the same kind, so this stays correct.
    const r = await processReply({ founderId, channel: "email", text: mail.text, source: "gmail", sourceId: mail.id, mailbox,
      from: mail.from, subject: mail.subject, headers: mail.headers,
      threadUrl: `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#all/${threadId}` });
    if (r.kind === "reply" || r.kind === "bounce") stop = true;
  }
  return stop;
}

export type SendResult = { touchId: string; label: string; outcome: string };

/** Re-checks everything at the moment of sending, then sends one email. */
export async function sendPlanned(p: Planned): Promise<SendResult> {
  const r = (outcome: string): SendResult => ({ touchId: p.touchId, label: p.label, outcome });
  const s = await getSettings();
  if (s.pause_everything === true || s.email_paused !== false) return r("not sent: email is paused");
  const box = (await loadBoxes()).find((b) => b.address === p.mailbox);
  if (!box || !boxActive(box)) return r(`not sent: mailbox ${p.mailbox} is paused${box?.paused_reason ? ` (${box.paused_reason})` : ""}`);
  const f = (await selectRows("founders", `select=status,email,email_status&id=eq.${p.founderId}`))[0] as any;
  if (!f || !IN_SEQUENCE.includes(f.status)) return r(`not sent: founder is ${f?.status ?? "missing"}`);
  if (normEmail(f.email) !== normEmail(p.to) || !EMAIL_SENDABLE.includes(f.email_status)) return r("not sent: address changed or no longer usable");
  const blocked = await emailBlocked(p.to);
  if (blocked) return r(`not sent: ${blocked}`);

  // Claim the touch so it can't go twice.
  const claimed = await updateRows("touches", `id=eq.${p.touchId}&status=eq.scheduled`, { status: "ready" });
  if (!claimed.length) return r("not sent: no longer scheduled");
  const release = (why: string) => updateRows("touches", `id=eq.${p.touchId}`, { status: "scheduled", skip_reason: why.slice(0, 120) });

  try {
    const token = await workspaceToken(p.mailbox);
    if (p.threadId && (await repliedInThread(token, p.mailbox, p.threadId, p.founderId))) return r("not sent: they replied in the thread");
    // Emails 2 and 3 link the plan page: it has to be live (step 6) before they go.
    const link = p.body.match(PLAN_LINK)?.[0];
    if (link) {
      const ok = await fetch(link, { method: "GET", redirect: "follow" }).then((x) => x.ok).catch(() => false);
      if (!ok) {
        await release("plan page not live");
        await alert({ kind: "problem", dedupeKey: `planpage:${todayIst()}`, text: `⚠️ Problem: ${link} doesn't load, so emails 2 and 3 are held until plan pages are live.` });
        return r("held: plan page not live");
      }
    }
    const raw = buildRaw({ fromName: p.fromName, from: p.mailbox, to: p.to, subject: p.subject, body: p.body, inReplyTo: p.inReplyTo, references: p.references });
    const sent = await gmailApi(token, "messages/send", { method: "POST", body: { raw: Buffer.from(raw).toString("base64url"), ...(p.threadId ? { threadId: p.threadId } : {}) } });
    const meta = await gmailApi(token, `messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`);
    const rfcId = (meta.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === "message-id")?.value ?? null;
    const at = new Date().toISOString();
    await updateRows("touches", `id=eq.${p.touchId}`, {
      status: "sent", sent_at: at, sent_by: "agent", skip_reason: null, from_mailbox: p.mailbox,
      gmail_thread_id: sent.threadId, gmail_message_id: sent.id, rfc_message_id: rfcId, subject: p.subject,
    });
    await insertRows("email_log", { touch_id: p.touchId, founder_id: p.founderId, mailbox: p.mailbox, to_address: p.to, kind: p.kind,
      subject: p.subject, gmail_id: sent.id, thread_id: sent.threadId, rfc_message_id: rfcId });
    if (p.kind === "email_1" && !box.cold_start) await updateRows("mailboxes", `address=eq.${encodeURIComponent(p.mailbox)}`, { cold_start: todayIst() });
    return r(`sent at ${at}`);
  } catch (e) {
    const msg = (e as Error).message;
    await release(`send failed: ${msg}`);
    await insertRows("email_log", { touch_id: p.touchId, founder_id: p.founderId, mailbox: p.mailbox, to_address: p.to, kind: p.kind, subject: p.subject, error: msg.slice(0, 500) });
    await alert({ kind: "problem", dedupeKey: `sendfail:${p.mailbox}:${todayIst()}`, text: `⚠️ Problem: an email from ${p.mailbox} didn't send\n${msg.slice(0, 300)}\nIt stays scheduled and is retried tomorrow.` });
    return r(`failed: ${msg}`);
  }
}

// ---------------------------------------------------------------- the guard (10.5)

async function autoPause(boxes: Box[], reason: string): Promise<void> {
  for (const b of boxes) {
    if (b.auto_paused) continue;
    await updateRows("mailboxes", `address=eq.${encodeURIComponent(b.address)}`, { auto_paused: true, paused_reason: reason.slice(0, 200) });
    await alert({ kind: "problem", loud: true, dedupeKey: `autopause:${b.address}:${todayIst()}`,
      text: `⛔ Email auto-paused: ${b.address}\nWhy: ${reason}\nNothing more goes from it until you resume it in Settings.` });
  }
}

/** Bounce rates per mailbox (10.5): over 2% in a day or 3% over 7 days pauses it. */
export async function bounceCheck(now = new Date()): Promise<string[]> {
  const s = await getSettings();
  const dayPct = Number(s.bounce_pause_daily_pct ?? 2), weekPct = Number(s.bounce_pause_7d_pct ?? 3);
  const today = todayIst(now), weekAgo = addDays(today, -6);
  const paused: string[] = [];
  for (const b of (await loadBoxes()).filter((x) => !x.auto_paused)) {
    const sends = await selectRows("email_log", `select=at&mailbox=eq.${encodeURIComponent(b.address)}&is_test=eq.false&error=is.null&kind=in.(email_1,email_2,email_3)&at=gte.${encodeURIComponent(istStart(weekAgo))}`);
    const bounces = await selectRows("replies", `select=received_at&mailbox=eq.${encodeURIComponent(b.address)}&kind=eq.bounce&is_test=eq.false&received_at=gte.${encodeURIComponent(istStart(weekAgo))}`);
    const todayIso = new Date(istStart(today)).getTime();
    const sDay = sends.filter((x) => new Date(String(x.at)).getTime() >= todayIso).length;
    const bDay = bounces.filter((x) => new Date(String(x.received_at)).getTime() >= todayIso).length;
    const pctDay = sDay ? (100 * bDay) / sDay : bDay ? 100 : 0;
    const pctWeek = sends.length ? (100 * bounces.length) / sends.length : bounces.length ? 100 : 0;
    let why: string | null = null;
    if (bDay && pctDay > dayPct) why = `bounces today ${bDay} of ${sDay} sent (${pctDay.toFixed(1)}%, limit ${dayPct}%)`;
    else if (bounces.length && pctWeek > weekPct) why = `bounces over 7 days ${bounces.length} of ${sends.length} sent (${pctWeek.toFixed(1)}%, limit ${weekPct}%)`;
    if (why) { await autoPause([b], why); paused.push(b.address); }
  }
  return paused;
}

/** Google Postmaster Tools (10.5): spam rate at or above 0.1% pauses every mailbox.
 *  Needs POSTMASTER_USER, a Workspace user who verified the domains in Postmaster Tools. */
export async function postmasterCheck(now = new Date()): Promise<string> {
  const user = process.env.POSTMASTER_USER;
  if (!user) return "Postmaster Tools not connected";
  const s = await getSettings();
  const limit = Number(s.spam_rate_pause_pct ?? 0.1);
  const boxes = await loadBoxes();
  const day = addDays(todayIst(now), -1).replace(/-/g, "");
  const token = await workspaceToken(user, [POSTMASTER_SCOPE]);
  const notes: string[] = [];
  for (const domain of [...new Set(boxes.map((b) => b.domain))]) {
    const res = await fetch(`https://gmailpostmastertools.googleapis.com/v1/domains/${domain}/trafficStats/${day}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 404) { notes.push(`${domain}: no data yet`); continue; }
    if (!res.ok) { notes.push(`${domain}: error ${res.status}`); continue; }
    const j = (await res.json()) as any;
    const pct = 100 * Number(j.userReportedSpamRatio ?? 0);
    notes.push(`${domain}: spam ${pct.toFixed(2)}%`);
    if (pct >= limit) await autoPause(boxes, `Postmaster Tools spam rate ${pct.toFixed(2)}% on ${domain} (limit ${limit}%)`);
  }
  return notes.join("; ");
}

/** Daily seed test (10.5): yesterday's seed emails are looked up in the seed inbox; one in spam
 *  pauses every mailbox. Needs SEED_ADDRESS and SEED_REFRESH_TOKEN (a read-only Gmail sign-in).
 *  During the December warm-up (pause: false) spam only alerts: email is off, so nothing is paused. */
export async function seedCheck(opts: { pause: boolean } = { pause: true }): Promise<string> {
  const addr = process.env.SEED_ADDRESS, rt = process.env.SEED_REFRESH_TOKEN;
  if (!addr || !rt) return "seed inbox not connected";
  const boxes = await loadBoxes();
  const token = await refreshedToken(rt, addr);
  const notes: string[] = [];
  for (const b of boxes) {
    const seed = (await selectRows("email_log", `select=at,rfc_message_id&mailbox=eq.${encodeURIComponent(b.address)}&kind=eq.seed&error=is.null&order=at.desc&limit=1`))[0];
    if (!seed?.rfc_message_id) continue;
    const id = String(seed.rfc_message_id).replace(/[<>]/g, "");
    const list = await gmailApi(token, `messages?includeSpamTrash=true&q=${encodeURIComponent(`rfc822msgid:${id}`)}`);
    const msgId = list.messages?.[0]?.id;
    let where = "missing";
    if (msgId) {
      const m = await gmailApi(token, `messages/${msgId}?format=minimal`);
      where = (m.labelIds ?? []).includes("SPAM") ? "spam" : "inbox";
    }
    await updateRows("mailboxes", `address=eq.${encodeURIComponent(b.address)}`, { seed_status: where, seed_checked_at: new Date().toISOString() });
    notes.push(`${b.address}: ${where}`);
    if (where === "spam" && opts.pause) await autoPause(boxes, `the seed email from ${b.address} landed in spam`);
    else if (where === "spam") await alert({ kind: "problem", dedupeKey: `seedspam:${b.address}:${todayIst()}`,
      text: `⚠️ Seed test: the email from ${b.address} landed in spam at ${addr}.\nEmail is off during warm-up, so nothing is paused. Keep warming up; from January 4 this pauses all email.` });
    else if (where === "missing") await alert({ kind: "problem", dedupeKey: `seedmissing:${b.address}:${todayIst()}`, text: `⚠️ The seed email from ${b.address} never arrived in the seed inbox. Worth a look.` });
  }
  return notes.join("; ") || "no seed sent yet";
}

/** Today's seed emails: one per mailbox that sends cold email today, a copy of its first email 1. */
export async function sendSeeds(planned: Planned[]): Promise<string[]> {
  if (!process.env.SEED_ADDRESS) return [];
  const done: string[] = [];
  for (const box of [...new Set(planned.filter((p) => p.kind === "email_1").map((p) => p.mailbox))]) {
    const p = planned.find((x) => x.mailbox === box && x.kind === "email_1")!;
    if (await sendSeedEmail(box, p.fromName, p.subject, p.body)) done.push(box);
  }
  return done;
}

/** One seed email, to the seed inbox only, logged so the next seedCheck can find it. */
async function sendSeedEmail(box: string, fromName: string, subject: string, body: string): Promise<boolean> {
  const addr = process.env.SEED_ADDRESS!;
  try {
    const token = await workspaceToken(box);
    const raw = buildRaw({ fromName, from: box, to: addr, subject, body });
    const sent = await gmailApi(token, "messages/send", { method: "POST", body: { raw: Buffer.from(raw).toString("base64url") } });
    const meta = await gmailApi(token, `messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`);
    const rfcId = (meta.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === "message-id")?.value ?? null;
    await insertRows("email_log", { mailbox: box, to_address: addr, kind: "seed", subject, gmail_id: sent.id, thread_id: sent.threadId, rfc_message_id: rfcId });
    return true;
  } catch (e) {
    await insertRows("email_log", { mailbox: box, to_address: addr, kind: "seed", subject, error: (e as Error).message.slice(0, 500) });
    return false;
  }
}

/** Warm-up seeds (Abhinav, Dec 16): while email is off, each warm-up mailbox sends the seed inbox one
 *  copy of a real written email 1, so inbox or spam outside our own Workspace is known before Jan 4.
 *  It goes to the seed inbox only, never to the founder it was written for. */
export async function sendWarmupSeeds(senders: string[]): Promise<string[]> {
  if (!process.env.SEED_ADDRESS) return [];
  const pool = ((await selectRows("founders", "select=messages&messages->email_1=not.is.null&limit=50")) as any[])
    .map((f) => f.messages?.email_1).filter((e) => e?.subject && e?.body);
  if (!pool.length) return [];
  const boxes = await loadBoxes();
  const done: string[] = [];
  for (const [k, box] of senders.entries()) {
    const e = pool[(k + new Date().getUTCDate()) % pool.length];
    const fromName = boxes.find((b) => b.address === box)?.from_name ?? "Abhinav";
    if (await sendSeedEmail(box, fromName, e.subject, e.body)) done.push(box);
  }
  return done;
}

/** The seed test's line for the morning ping: each mailbox's latest result from the last 36 hours. */
export async function seedLine(): Promise<string | null> {
  if (!process.env.SEED_ADDRESS) return null;
  const rows = (await selectRows("mailboxes", "select=address,seed_status,seed_checked_at&order=address")) as any[];
  const recent = rows.filter((b) => b.seed_checked_at && Date.now() - Date.parse(b.seed_checked_at) < 36 * 3600_000);
  if (!recent.length) return "Seed test (outside Gmail): no result yet";
  const spam = recent.some((b) => b.seed_status === "spam");
  return `${spam ? "⚠️ " : ""}Seed test (outside Gmail): ${recent.map((b) => `${b.address} ${b.seed_status}`).join(", ")}`;
}
