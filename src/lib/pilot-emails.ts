// Emails to founders who paid for the pilot (website repo: docs/pilot-onboarding/agent-spec.md).
// All plain text, from abhinav@unmutedstudio.com, one Gmail thread per pilot, never the cold mailboxes.
// - Fixed text, sent by itself: welcome, booking reminder, your two weeks, nudge, refund asked, refund done,
//   and one note to a founder who left the checkout.
// - Drafted here, approved by Abhinav on the Pilots page: profile, first posts, first videos, scripts, recap.
// Day N counts from the onboarding call (booked_start) in the founder's own time zone, and goes out from 9 AM there.
// Runs hourly inside reply-watcher, and at once after each website event through the pilot-mail task.
// Real founders get nothing until "Pilot emails" is on: the emails link to the new pilot page.

import { addDays, monthDay, todayIst, type Ymd } from "./dates";
import { gmailApi, workspaceToken } from "./google";
import { buildRaw } from "./mime";
import { normEmail } from "./normalize";
import { ownWords } from "./replies";
import { getSettings, insertIgnore, rpc, selectRows, updateRows } from "./supabase";
import { alert } from "./telegram";
import { toMail } from "./gmail";

const HOUR = 3600_000;
const SEND_AT = "09:00";
export const PLACEHOLDER = /\[[^\]]+\]/;   // a draft still holding one can't be approved
export const pilotPage = (sessionId: string) => `https://www.unmutedstudio.com/welcome/${sessionId}`;

export type Pilot = {
  id: string; founder_id: string | null; stripe_payment_id: string; customer_email: string | null; customer_name: string | null;
  company: string | null; paid_at: string; booked_start: string | null; booking_time_zone: string | null; intake_at: string | null;
  refund_requested_at: string | null; refunded: boolean; duplicate_of: string | null; decision: "stay" | "stop" | null;
  is_test: boolean; emails_sent: Record<string, string>; founder?: { first_name: string | null; company: string | null; email: string | null } | null;
};
export type PilotMail = { key: string; subject: string; body: string; needsOk: boolean; due: boolean };

// ---------------------------------------------------------------- dates in the founder's time zone

const zone = (p: Pick<Pilot, "booking_time_zone">) => {
  try { new Intl.DateTimeFormat("en-US", { timeZone: p.booking_time_zone ?? "" }); return p.booking_time_zone || "America/Los_Angeles"; }
  catch { return "America/Los_Angeles"; }
};
const localDay = (at: Date, tz: string): Ymd => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(at);
const localHm = (at: Date, tz: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

/** Has 9 AM of day N come, where the founder is? Day 1 is the day of the onboarding call. */
export function dayReached(p: Pick<Pilot, "booked_start" | "booking_time_zone">, n: number, now = new Date()): boolean {
  if (!p.booked_start) return false;
  const tz = zone(p);
  return `${localDay(now, tz)} ${localHm(now, tz)}` >= `${addDays(localDay(new Date(p.booked_start), tz), n - 1)} ${SEND_AT}`;
}
/** "Tuesday, January 5 at 10:00 AM PST" */
const callTime = (p: Pilot) => {
  const at = new Date(p.booked_start!), tz = zone(p);
  return `${at.toLocaleDateString("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" })} at ${at.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).replace(/\u202f/g, " ")}`;
};

// ---------------------------------------------------------------- the emails

const firstName = (p: Pilot) => (p.founder?.first_name || p.customer_name || "").trim().split(/\s+/)[0] || "there";
const list = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join("\n\n");

/** Every email this pilot should have by now. The sender skips the ones already sent. */
export function mailsFor(p: Pilot, s: Record<string, unknown>, now = new Date()): PilotMail[] {
  const first = firstName(p), page = pilotPage(p.stripe_payment_id), hi = `Hi ${first},`;
  const mail = (key: string, subject: string, body: string, due: boolean, needsOk = false): PilotMail => ({ key, subject, body, needsOk, due });

  // A refund ends everything else.
  if (p.refunded) return [mail("refund_done", "Your refund is done", list(hi,
    p.duplicate_of ? "Your second $1,000 payment is refunded. Your pilot is unchanged."
      : "Your $1,000 refund is done on our side. Banks take 5 to 10 business days to show it.\nAnything that already went out is yours to keep. Thanks for giving it a go.",
    "Abhinav"), true)];
  if (p.duplicate_of) return [];
  if (p.refund_requested_at) return [mail("refund_asked", `Re: You're in, ${first}`, list("Got it. I'll send your $1,000 back today and confirm here when it's done.", "Abhinav"), true)];

  const out: PilotMail[] = [];
  const age = now.getTime() - Date.parse(p.paid_at);
  const off = s.no_cold_email_window as { start: Ymd; end: Ymd } | undefined;
  const paidDay = todayIst(new Date(p.paid_at));
  const holiday = off && paidDay >= off.start && paidDay <= off.end;

  if (age < 7 * 24 * HOUR) out.push(mail("welcome", `You're in, ${first}`, list(hi,
    "Thanks, your $1,000 came through.",
    "Two things on your page, about five minutes:\n1. Book your onboarding call, any day that suits you. Your two weeks start there.\n2. Four short questions, so the first scripts sound like you",
    page,
    "You record on your own phone or laptop. No kit, no studio. We direct you live.",
    "If you wouldn't post what we make, you get the full $1,000 back.",
    "Reply to this email any time. It comes straight to me.",
    holiday && `We're off from ${monthDay(off.start)} to ${monthDay(off.end)}, so replies may take a day and the first call times open after the break.`,
    "Abhinav"), true));

  if (!p.booked_start) {
    if (age >= 24 * HOUR && age < 7 * 24 * HOUR) out.push(mail("book_reminder", `Re: You're in, ${first}`, list(
      `One thing left: book your onboarding call. Your two weeks start the day of the call.${p.intake_at ? "" : "\nAnd the four questions, if you have three minutes."}\n${page}`, "Abhinav"), true));
    return out;
  }

  // Booked. A new time gets the dates again, in the same thread.
  const moved = Object.keys(p.emails_sent ?? {}).some((k) => k.startsWith("two_weeks:"));
  const twoWeeksKey = `two_weeks:${new Date(p.booked_start).toISOString()}`;
  if (now.getTime() < Date.parse(p.booked_start)) out.push(mail(twoWeeksKey, `${moved ? "Re: " : ""}Your two weeks`, list(hi,
    `Your onboarding call is ${callTime(p)}. Here's what follows:`,
    [`Day 1, ${monthDay(localDay(new Date(p.booked_start), zone(p)))}: the call. One hour, phone or laptop at eye level, light in front of you, a quiet room. We set up your frame and record your first videos together.`,
      "Day 2: your new profile (LinkedIn headline, About, banner, X bio) to approve",
      "Day 3: your first written posts to approve, about 10 minutes",
      "Day 5: your first videos",
      "Day 8: your second recording, scripted the day before",
      "Day 12: a one-page recap, and stay or stop"].join("\n"),
    `Everything comes by email. Your page has the whole two weeks: ${page}`,
    "Abhinav"), true));

  const work = (day: number, key: string, subject: string, body: string) => {
    if (dayReached(p, day - 1, now)) out.push(mail(key, subject, list(hi, body, "Abhinav"), dayReached(p, day, now), true));
  };
  const stay = (s.stay_payment_link as string | null) || null;
  if (p.decision !== "stop") {
    work(2, "profile", "Your profile, ready to approve", "Your new profile is ready: LinkedIn headline, About, banner and X bio.\n[paste the link to the profile draft]\n\nReply \"yes\" to use it as it is, or tell me what to change.");
    work(3, "posts", "Your first posts to approve (10 minutes)", "Your first posts are here, about 10 minutes to read:\n[paste the link to the posts]\n\nChange anything that doesn't sound like you, then reply \"yes\". Nothing goes out before that.");
    work(5, "videos", "Your first videos", "Your first videos from the call are ready:\n[paste the link to the videos]\n\nTell me which ones you'd post and what you'd change.");
    work(7, "scripts", "Your scripts for your second recording", "Your second recording is tomorrow. The scripts:\n[paste the link to the scripts]\n\nSame setup as last time: phone or laptop at eye level, light in front of you, a quiet room. Change any line that isn't how you'd say it.");
    if (p.decision === null) work(12, "recap", "Your two weeks, and what's next", list(
      "What went out: [fill in]\nWhat people responded to: [fill in]\nWhat we'd do next: [fill in]",
      "Stay or stop, your call:",
      `Stay: it becomes Unmuted 90 at $4,000 a month for 90 days, with your $1,000 off month one.\nMonth one is $3,000: ${stay ?? "[paste the $3,000 payment link]"}\nStop: just reply "stop". Anything that went out is yours.`,
      "And if you wouldn't post what we made, reply \"refund\" and you get the full $1,000 back."));
  }
  if (p.decision === null && p.emails_sent?.recap && dayReached(p, 16, now)) out.push(mail("nudge", "Re: Your two weeks, and what's next", list(hi,
    `Did you decide? ${stay ? `To stay, month one is here: ${stay}` : "To stay, reply \"stay\" and I'll send the link."}\nTo stop, reply "stop". Either is fine, and nothing is charged by itself.`,
    "Abhinav"), true));
  return out;
}

// ---------------------------------------------------------------- sending

const box = (s: Record<string, unknown>) => String(s.pilot_mailbox ?? "abhinav@unmutedstudio.com");
const testTo = (s: Record<string, unknown>) => String(s.pilot_test_address ?? "unmutedstudio.com@gmail.com");
const name = (p: Pilot) => p.founder?.first_name ? `${p.founder.first_name}${p.founder.company ? ` (${p.founder.company})` : ""}` : p.customer_name ?? p.customer_email ?? "A founder";
/** Google said no, so nothing went out and it's safe to try again. A dropped connection isn't. */
const refused = (e: unknown) => /^(Gmail messages\/send failed|Google sign-in|Sending mailboxes)/.test((e as Error).message);

async function sendMail(s: Record<string, unknown>, m: { to: string; cc?: string | null; subject: string; body: string; threadId?: string | null; refs?: string[]; test: boolean }) {
  const from = box(s);
  const token = await workspaceToken(from);
  const raw = buildRaw({ fromName: "Abhinav", from, to: m.test ? testTo(s) : m.to, cc: m.test ? null : m.cc, subject: m.test ? `[TEST] ${m.subject}` : m.subject,
    body: m.body, inReplyTo: m.refs?.at(-1), references: m.refs, unsubscribe: false });
  const sent = await gmailApi(token, "messages/send", { method: "POST", body: { raw: Buffer.from(raw).toString("base64url"), ...(m.threadId ? { threadId: m.threadId } : {}) } });
  const meta = await gmailApi(token, `messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`).catch(() => null);
  const rfc = (meta?.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === "message-id")?.value ?? null;
  return { gmail_id: String(sent.id), thread_id: String(sent.threadId), rfc_message_id: rfc as string | null };
}

/** Sends a claimed row. The claim is what stops two runs sending the same email. */
async function deliver(s: Record<string, unknown>, p: Pilot, row: any): Promise<boolean> {
  const before = (await selectRows("pilot_emails", `select=thread_id,rfc_message_id&pilot_id=eq.${p.id}&status=eq.sent&order=sent_at.asc`)) as any[];
  const alsoAt = normEmail(p.founder?.email ?? null);
  const cc = row.key === "welcome" && alsoAt && alsoAt !== normEmail(p.customer_email) ? alsoAt : null;
  try {
    const r = await sendMail(s, { to: p.customer_email!, cc, subject: row.subject, body: row.body, test: p.is_test,
      threadId: before.at(-1)?.thread_id ?? null, refs: before.map((b) => b.rfc_message_id).filter(Boolean) });
    const at = new Date().toISOString();
    await updateRows("pilot_emails", `id=eq.${row.id}`, { ...r, status: "sent", sent_at: at, error: null, updated_at: at });
    p.emails_sent = { ...p.emails_sent, [row.key]: at };
    await updateRows("pilots", `id=eq.${p.id}`, { emails_sent: p.emails_sent });
    return true;
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await updateRows("pilot_emails", `id=eq.${row.id}`, { ...(refused(e) ? { status: "failed" } : {}), error: msg, updated_at: new Date().toISOString() });
    await alert({ kind: "problem", loud: true, isTest: p.is_test, founderId: p.founder_id, dedupeKey: `pilot-email:${row.id}`,
      text: `⚠️ The "${row.subject}" email to ${name(p)} ${refused(e) ? "didn't go out. I'll keep trying every hour." : "may or may not have gone out, so I won't send it again. Check your Sent folder."}\n${msg}` });
    return false;
  }
}

async function loadPilots(filter: string): Promise<Pilot[]> {
  return (await selectRows("pilots", `select=*,founder:founders(first_name,company,email)&${filter}`)) as unknown as Pilot[];
}

export async function runPilotEmails(now = new Date(), only?: string): Promise<{ sent: string[]; drafted: string[]; note?: string }> {
  const out = { sent: [] as string[], drafted: [] as string[] };
  const s = await getSettings();
  const since = encodeURIComponent(new Date(now.getTime() - 90 * 24 * HOUR).toISOString());
  const all = await loadPilots(only ? `id=eq.${only}` : `paid_at=gte.${since}&order=paid_at.asc`);
  for (const p of all) await pilotAlerts(p, now);
  if (s.pause_everything === true) return { ...out, note: "everything is paused" };
  const on = s.pilot_emails_on === true;

  for (const p of all) {
    if ((!on && !p.is_test) || !p.customer_email) continue;
    const rows = (await selectRows("pilot_emails", `select=*&pilot_id=eq.${p.id}`)) as any[];
    for (const m of mailsFor(p, s, now)) {
      const have = rows.find((r) => r.key === m.key);
      let claimed: any = null;
      if (m.needsOk) {
        if (!have) {
          const d = await insertIgnore("pilot_emails", [{ pilot_id: p.id, key: m.key, subject: m.subject, body: m.body, needs_ok: true, status: "draft" }], "pilot_id,key");
          if (d.length) {
            out.drafted.push(`${m.key} for ${name(p)}`);
            await alert({ kind: "problem", isTest: p.is_test, founderId: p.founder_id, dedupeKey: `pilot-draft:${d[0].id}`,
              text: `${p.is_test ? "[TEST] " : ""}📝 "${m.subject}" for ${name(p)} is due tomorrow at 9 AM their time. Add the link and approve it on the Pilots page.` });
          }
          continue;
        }
        if (!m.due) continue;
        if (have.status === "draft") {
          await alert({ kind: "problem", loud: true, isTest: p.is_test, founderId: p.founder_id, dedupeKey: `pilot-late:${have.id}`,
            text: `${p.is_test ? "[TEST] " : ""}⏰ "${have.subject}" for ${name(p)} is due now and still waits for your OK on the Pilots page.` });
          continue;
        }
        claimed = (await updateRows("pilot_emails", `id=eq.${have.id}&status=in.(approved,failed)`, { status: "sending", updated_at: new Date().toISOString() }))[0];
      } else if (!have) {
        claimed = (await insertIgnore("pilot_emails", [{ pilot_id: p.id, key: m.key, subject: m.subject, body: m.body, status: "sending" }], "pilot_id,key"))[0];
      } else if (have.status === "failed") {
        claimed = (await updateRows("pilot_emails", `id=eq.${have.id}&status=eq.failed`, { status: "sending", updated_at: new Date().toISOString() }))[0];
      }
      if (claimed && await deliver(s, p, claimed)) out.sent.push(`${m.key} to ${name(p)}`);
    }
    // A run that died between claiming and sending: say so once, never guess.
    for (const r of rows.filter((x) => x.status === "sending" && now.getTime() - Date.parse(x.updated_at) > HOUR)) {
      await alert({ kind: "problem", loud: true, isTest: p.is_test, founderId: p.founder_id, dedupeKey: `pilot-email:${r.id}`,
        text: `⚠️ The "${r.subject}" email to ${name(p)} stopped halfway and may or may not have gone out. Check your Sent folder.` });
    }
  }
  if (!only) out.sent.push(...await checkoutNotes(s, on, now));
  return out;
}

/** Not booked after 48 hours (quiet) and 5 days (loud), and where things stand on day 14. */
async function pilotAlerts(p: Pilot, now: Date) {
  if (p.refunded || p.duplicate_of || p.refund_requested_at) return;
  const age = now.getTime() - Date.parse(p.paid_at), tag = p.is_test ? "[TEST] " : "";
  const say = (key: string, loud: boolean, text: string) => alert({ kind: "problem", loud, isTest: p.is_test, founderId: p.founder_id, dedupeKey: `${key}:${p.id}`, text: tag + text });
  if (!p.booked_start && age >= 5 * 24 * HOUR) await say("pilot-unbooked-5d", true, `📅 ${name(p)} paid 5 days ago and still hasn't booked the onboarding call. Write to them yourself: ${p.customer_email ?? "no email"}`);
  else if (!p.booked_start && age >= 48 * HOUR) await say("pilot-unbooked-48h", false, `📅 ${name(p)} paid 2 days ago and hasn't booked the onboarding call yet. They've had one reminder.`);
  if (dayReached(p, 14, now) && !dayReached(p, 21, now)) await say("pilot-day14", false, `🏁 Day 14 for ${name(p)}: ${p.decision === "stay" ? "they're staying." : p.decision === "stop" ? "they stopped." : "no answer yet on stay or stop."}`);
}

/** One note, 24 hours after a checkout was left. Never to someone who paid, or who said stop. */
async function checkoutNotes(s: Record<string, unknown>, on: boolean, now: Date): Promise<string[]> {
  const iso = (h: number) => encodeURIComponent(new Date(now.getTime() - h * HOUR).toISOString());
  const rows = (await selectRows("pilot_checkouts",
    `select=*&outcome=eq.abandoned&email=not.is.null&followed_up_at=is.null&created_at=lte.${iso(24)}&created_at=gte.${iso(7 * 24)}${on ? "" : "&is_test=eq.true"}&order=created_at.asc&limit=10`)) as any[];
  const sent: string[] = [];
  for (const c of rows) {
    const email = normEmail(c.email);
    if (!email) continue;
    const e = encodeURIComponent(email);
    const [paid, stopped, earlier] = await Promise.all([
      selectRows("pilots", `select=id&or=(customer_email.ilike.${e}${c.slug ? `,slug.eq.${c.slug}` : ""})&limit=1`),
      selectRows("do_not_contact", `select=id&email=eq.${e}&reason=in.(said_stop,manual)&scope=in.(all,email)&limit=1`),
      selectRows("pilot_checkouts", `select=session_id&email=ilike.${e}&followed_up_at=not.is.null&limit=1`),
    ]);
    const claimed = await updateRows("pilot_checkouts", `session_id=eq.${encodeURIComponent(c.session_id)}&followed_up_at=is.null`, { followed_up_at: new Date().toISOString() });
    if (!claimed.length || paid.length || stopped.length || earlier.length) continue;
    const first = String(c.name ?? "").trim().split(/\s+/)[0] || "there";
    try {
      await sendMail(s, { to: email, subject: "Your pilot", test: c.is_test, body: list(`Hi ${first},`, "Saw you started the pilot checkout and didn't finish. Anything I can answer?", "Abhinav") });
      sent.push(`checkout note to ${email}`);
    } catch (err) {
      if (refused(err)) await updateRows("pilot_checkouts", `session_id=eq.${encodeURIComponent(c.session_id)}`, { followed_up_at: null });
      await alert({ kind: "problem", isTest: c.is_test, dedupeKey: `checkout-note:${c.session_id}`, text: `⚠️ The note to ${email}, who left the checkout, didn't go out.\n${(err as Error).message.slice(0, 200)}` });
    }
  }
  return sent;
}

// ---------------------------------------------------------------- their replies

export type ReplyKind = "refund" | "refund_unclear" | "stop" | "reply";
/** A short, plain "refund" is a request. A question or a longer message about refunds is for Abhinav to read:
 *  a refund is never promised on a guess. */
export function replyKind(words: string, recapSent: boolean): ReplyKind {
  const t = words.trim();
  if (/\brefund/i.test(t)) return (t.match(/\S+/g) ?? []).length <= 12 && !/\?|\b(no|not|don'?t|without|never)\b/i.test(t) ? "refund" : "refund_unclear";
  if (recapSent && /^\W*stop\b/i.test(t) && (t.match(/\S+/g) ?? []).length <= 12) return "stop";
  return "reply";
}

/** Reads new mail from paying founders in Abhinav's mailbox. It searches for their addresses only. */
export async function pollPilotReplies(): Promise<string[]> {
  const s = await getSettings();
  const since = encodeURIComponent(new Date(Date.now() - 60 * 24 * HOUR).toISOString());
  const pilots = (await loadPilots(`paid_at=gte.${since}&duplicate_of=is.null&customer_email=not.is.null&is_test=eq.false&order=paid_at.desc`));
  if (!pilots.length) return [];
  const mailbox = box(s), token = await workspaceToken(mailbox);
  const from = [...new Set(pilots.map((p) => normEmail(p.customer_email)).filter(Boolean))];
  const found: any[] = (await gmailApi(token, `messages?includeSpamTrash=true&maxResults=50&q=${encodeURIComponent(`from:{${from.join(" ")}} newer_than:3d`)}`)).messages ?? [];
  if (!found.length) return [];
  const seen = new Set((await selectRows("inbox_seen", `select=message_id&mailbox=eq.${encodeURIComponent(mailbox)}&message_id=in.(${found.map((m) => m.id).join(",")})`)).map((r) => String(r.message_id)));
  const out: string[] = [];
  for (const { id } of found.filter((m) => !seen.has(m.id))) {
    const mail = toMail(await gmailApi(token, `messages/${id}?format=full`));
    const sender = normEmail(mail.from.match(/<([^>]+)>/)?.[1] ?? mail.from);
    const p = pilots.find((x) => normEmail(x.customer_email) === sender);
    const auto = /^auto-/i.test(mail.headers["auto-submitted"] ?? "");
    if (p && !auto) out.push(await pilotReply(p, mail));
    await insertIgnore("inbox_seen", [{ mailbox, message_id: id, outcome: p ? (auto ? "auto-reply" : "pilot reply") : "not a pilot" }], "mailbox,message_id");
  }
  return out;
}

export async function pilotReply(p: Pilot, mail: { id: string; threadId: string; text: string }): Promise<string> {
  const words = ownWords(mail.text);
  const inThread = (await selectRows("pilot_emails", `select=id&pilot_id=eq.${p.id}&thread_id=eq.${encodeURIComponent(mail.threadId)}&limit=1`)).length > 0;
  const kind = inThread ? replyKind(words, !!p.emails_sent?.recap) : "reply";
  const quote = `"${words.slice(0, 300)}"`;
  const say = (loud: boolean, text: string) => alert({ kind: loud ? "reply_loud" : "reply_quiet", loud, isTest: p.is_test, founderId: p.founder_id, dedupeKey: `pilot-reply:${mail.id}`, text: `${p.is_test ? "[TEST] " : ""}${text}` });
  if (kind === "refund") {
    const token = String((await selectRows("app_secrets", "select=value&name=eq.pilot_writer_token"))[0]?.value ?? "");
    await rpc("pilot_event", { p_token: token, p_payment_id: p.stripe_payment_id, p_kind: "refund_requested", p_data: { reason: words.slice(0, 300) } });
  } else if (kind === "stop") {
    await updateRows("pilots", `id=eq.${p.id}`, { decision: "stop" });
    await say(false, `${name(p)} is stopping after the pilot.\n${quote}`);
  } else {
    await say(true, `💬 ${name(p)} (paid pilot) wrote to you${kind === "refund_unclear" ? " and mentions a refund. I haven't answered: read it first" : ""}.\n${quote}`);
  }
  return `${kind} from ${name(p)}`;
}
