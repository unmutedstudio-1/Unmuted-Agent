// What happens on any reply (spec 9.2), the suggested answers (8.8) and the alert (9.3).
// Every detector (Gmail, forwarded LinkedIn/X notifications, the Send Desk R key, tests)
// ends up in processReply, so the rules live in one place.

import { addDays, monthDay, pilotMonday, todayIst, weekday, type Ymd } from "./dates";
import { chatJson } from "./llm";
import { planUrl } from "./messages";
import { normCompany, normEmail, normLinkedin, normXHandle } from "./normalize";
import { Spend } from "./spend";
import { getSettings, insertIgnore, insertRows, selectRows, updateRows } from "./supabase";
import { alert, type Button } from "./telegram";

export type Channel = "email" | "linkedin" | "x" | "plan_page";
export type ReplyClass = "details" | "price" | "not_now" | "in_house" | "how_email" | "stop" | "other";
export type Kind = "reply" | "out_of_office" | "bounce" | "auto_reply";

/** 8.8: the status each class leads to. */
const STATUS: Record<ReplyClass, string> = {
  details: "interested", price: "interested", not_now: "not_now", in_house: "not_now",
  how_email: "replied", stop: "do_not_contact", other: "replied",
};
const LABEL: Record<ReplyClass, string> = {
  details: "Yes, send the details", price: "How much?", not_now: "Not right now", in_house: "We do it ourselves",
  how_email: "How did you get my email?", stop: "Not interested / stop", other: "Something else",
};
// Statuses a new reply never pulls a founder back down from.
const AHEAD = ["call", "pilot_paid", "client"];
const OPEN_TOUCH = `status=in.(scheduled,ready)`;
const DESK_URL = "https://unmuted-agent.vercel.app/desk";

export type ReplyInput = {
  founderId: string | null;
  channel: Channel;
  text: string | null;
  source: "gmail" | "notification" | "desk" | "test";
  sourceId: string;
  mailbox?: string | null;
  from?: string | null;
  subject?: string | null;
  headers?: Record<string, string>;
  threadUrl?: string | null;
  isTest?: boolean;
  replyId?: string;          // an existing replies row (the desk R key writes one first)
  now?: Date;
};

// ---------------------------------------------------------------- code checks

/** Drop quoted history and signatures, so classification sees only what they wrote. */
export function ownWords(text: string | null): string {
  if (!text) return "";
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) break;
    if (/^On .{4,200}wrote:\s*$/i.test(l.trim())) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(l.trim())) break;
    if (/^From: .+/i.test(l.trim()) && out.length) break;
    if (/^--\s*$/.test(l)) break;
    out.push(l);
  }
  return out.join("\n").trim();
}

/** Bounces and auto-replies, from headers and subject (not a reply: 9.1). */
export function autoKind(i: { from?: string | null; subject?: string | null; headers?: Record<string, string> }): Kind {
  const h = Object.fromEntries(Object.entries(i.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const from = (i.from ?? "").toLowerCase();
  const subject = (i.subject ?? "").trim();
  if (/mailer-daemon|postmaster@/.test(from) || /^(delivery status notification|undeliverable|undelivered mail|mail delivery (failed|subsystem)|returned mail|failure notice|delivery (failure|has failed))/i.test(subject)) return "bounce";
  if (/^(automatic reply|auto(matic)?[- ]?reply|autoreply|out of (the )?office|ooo\b|away from (the )?office|on (vacation|holiday|leave))/i.test(subject)) return "out_of_office";
  // Outlook puts X-Auto-Response-Suppress on ordinary human mail, so it is not a signal here.
  const auto = h["auto-submitted"];
  if ((auto && auto !== "no") || h["x-autoreply"] || h["x-autorespond"] || /auto[_-]?reply/i.test(h["precedence"] ?? "")) {
    return /office|vacation|holiday|leave|away|travel/i.test(subject) ? "out_of_office" : "auto_reply";
  }
  return "reply";
}

/** "Stop", "unsubscribe" or "remove me" (9.2 step 6): no model needed. */
export function saysStop(words: string): boolean {
  const t = words.slice(0, 400);
  return /^\s*stop[\s.!]*$/i.test(t)
    || /\b(unsubscribe|remove me|take me off|stop (e-?mailing|contacting|messaging|writing to|sending)|do not (contact|e-?mail|message) me|don'?t (contact|e-?mail|message|write to) me)\b/i.test(t);
}

// ---------------------------------------------------------------- dates and answers

/** 8.8 "Not now": W27 rechecks 6 weeks before Demo Day; after Demo Day, in 8 weeks. Weekdays only. */
export function recheckDate(group: string | null, settings: Record<string, unknown>, today: Ymd = todayIst()): Ymd {
  const weeks = (settings.not_now_recheck ?? {}) as { w27_weeks_before_demo_day?: number; after_demo_day_weeks?: number };
  let d = addDays(today, 7 * Number(weeks.after_demo_day_weeks ?? 8));
  if (group === "w27") {
    const before = addDays(String(settings.demo_day_w27 ?? "2027-03-24"), -7 * Number(weeks.w27_weeks_before_demo_day ?? 6));
    if (before > today) d = before;
  }
  while ([0, 6].includes(weekday(d))) d = addDays(d, 1);
  return d;
}

const monthName = (d: Ymd) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

/** 8.8 suggested answers, filled in. "other" comes from the model. */
export function answerFor(cls: ReplyClass, f: any, x: { pilotMonday: Ymd; booking: string | null; recheck: Ymd; other?: string | null }): string {
  const first = f.first_name ?? "there";
  const plan = planUrl(f.slug);
  const booking = x.booking || "[booking link not set in Settings]";
  switch (cls) {
    case "details":
      return `Here it is, ${first}: ${plan}. It has what you'd be known for, your first videos and posts, what the two weeks look like, and the button to start. The next pilot starts Monday ${monthDay(x.pilotMonday)}. If you'd rather ask first, pick 15 minutes: ${booking}`;
    case "price":
      return `$4,000 a month for 90 days. You start with a two week pilot for $1,000, refunded if you wouldn't post the work and taken off month one if you stay. Everything's here: ${plan}`;
    case "not_now":
      return `Makes sense. Mind if I check back in ${monthName(x.recheck)}?`;
    case "in_house":
      return "Good to hear. If you ever want a second pair of eyes on a video or post, send it over, no charge.";
    case "how_email":
      return `I found ${f.company} in the YC directory and your address on ${f.email_source || "your company's website"}. I won't write again if you'd rather I didn't.`;
    case "stop":
      return `Got it, I won't write again. Good luck with ${f.company}.`;
    case "other":
      return (x.other ?? "").trim() || "(No suggestion: answer in your own words.)";
  }
}

const CLASSIFY_PROMPT = `You sort replies to cold outreach from Abhinav at Unmuted, a media team for YC founders.
Pick exactly one class for the founder's reply:
- details: they want to know more, ask what the pilot looks like, say yes, or ask for the link or details
- price: they ask what it costs
- not_now: interested in principle but the timing is wrong, busy, ask to check back later
- in_house: they handle content themselves or already have someone
- how_email: they ask how we got their email or contact
- stop: not interested, no thanks, stop, unsubscribe, remove me, annoyed
- out_of_office: an automatic out-of-office or away message, not written to us
- other: anything else (a question, a comment, a referral, a meeting request)
If the class is "other", also write a suggested answer Abhinav could send: under 60 words, plain and friendly,
first name only, no em dashes, no exclamation marks, no invented facts, numbers, clients or results.
Facts you may use: Unmuted is $4,000 a month for 90 days, starting with a two week pilot for $1,000 that is
refunded if they wouldn't post the work; their plan page link is given below.
Reply with JSON only: {"class": "...", "answer": "..." or null}`;

// ---------------------------------------------------------------- the main path

async function founderRow(id: string) {
  const rows = await selectRows("founders",
    `select=id,slug,first_name,last_name,company,yc_batch,founder_group,status,email,email_source,linkedin_url,x_handle,page_views,page_last_viewed&id=eq.${id}`);
  return rows[0] as any;
}

/** 9.2 step 1: every scheduled touch on every channel, cancelled at once. */
export async function stopAllTouches(founderId: string, why: string): Promise<number> {
  const rows = await updateRows("touches", `founder_id=eq.${founderId}&${OPEN_TOUCH}`, { status: "cancelled", skip_reason: why.slice(0, 120) });
  return rows.length;
}

async function addDoNotContact(f: any, isTest: boolean) {
  const row = {
    email: normEmail(f.email), linkedin_url: normLinkedin(f.linkedin_url), x_handle: normXHandle(f.x_handle),
    company: normCompany(f.company), person_name: [f.first_name, f.last_name].filter(Boolean).join(" ") || null,
    reason: "said_stop", note: isTest ? "TEST reply (step 4): remove after the test" : `said stop (${todayIst()})`,
  };
  await insertRows("do_not_contact", row);
}

function channelName(c: Channel) {
  return c === "x" ? "X" : c === "linkedin" ? "LinkedIn" : c === "plan_page" ? "the plan page" : "email";
}

function threadButton(i: ReplyInput): string {
  if (i.threadUrl) return i.threadUrl;
  if (i.channel === "linkedin") return "https://www.linkedin.com/messaging/";
  if (i.channel === "x") return "https://x.com/messages";
  return DESK_URL;
}

export type ReplyResult = {
  replyId: string | null;
  kind: Kind;
  cls: ReplyClass | null;
  status: string | null;
  touchesCancelled: number;
  alert: string;
  duplicate?: boolean;
};

export async function processReply(i: ReplyInput): Promise<ReplyResult> {
  const now = i.now ?? new Date();
  const kind = autoKind(i);
  const words = ownWords(i.text);
  const tag = i.isTest ? "[TEST] " : "";

  // Record it first: the unique (source, source_id) key means a message is handled once.
  let replyId = i.replyId ?? null;
  if (!replyId) {
    const ins = await insertIgnore("replies", [{
      founder_id: i.founderId, channel: i.channel, text: i.text?.slice(0, 8000) ?? null, received_at: now.toISOString(),
      source: i.source, source_id: i.sourceId, mailbox: i.mailbox ?? null, from_address: i.from ?? null,
      subject: i.subject ?? null, thread_url: i.threadUrl ?? null, kind, is_test: !!i.isTest,
    }], "source,source_id");
    if (!ins.length) return { replyId: null, kind, cls: null, status: null, touchesCancelled: 0, alert: "duplicate", duplicate: true };
    replyId = String(ins[0].id);
  }
  const done = (patch: Record<string, unknown>) => updateRows("replies", `id=eq.${replyId}`, { ...patch, processed_at: new Date().toISOString() });

  // No founder matched: tell Abhinav quietly, change nothing.
  if (!i.founderId) {
    await done({ classification: null });
    const a = await alert({ kind: "problem", isTest: i.isTest, replyId, now, dedupeKey: `unmatched:${i.source}:${i.sourceId}`,
      text: `${tag}A ${channelName(i.channel)} reply I couldn't match to a founder\nFrom: ${i.from ?? "unknown"}\n"${words.slice(0, 300)}"` });
    return { replyId, kind, cls: null, status: null, touchesCancelled: 0, alert: a };
  }

  const f = await founderRow(i.founderId);
  const name = [f.first_name, f.last_name].filter(Boolean).join(" ");
  const who = `${name} (${f.company}${f.yc_batch ? `, ${f.yc_batch}` : ""})`;

  // Out-of-office and other auto-replies are not replies (9.1): nothing changes.
  if (kind === "out_of_office" || kind === "auto_reply") {
    await done({ classification: kind });
    return { replyId, kind, cls: null, status: f.status, touchesCancelled: 0, alert: "none (not a reply)" };
  }

  // Bounce: email can't reach them. Stop the remaining emails and flag it once.
  if (kind === "bounce") {
    await updateRows("founders", `id=eq.${f.id}`, { email_status: "invalid" });
    // That address goes on do_not_contact for email only; LinkedIn and X carry on (Abhinav, Dec 14).
    if (f.email) await insertRows("do_not_contact", {
      email: normEmail(f.email), scope: "email", reason: "bounced",
      person_name: [f.first_name, f.last_name].filter(Boolean).join(" ") || null,
      note: i.isTest ? "TEST bounce: remove after the test" : `bounced ${todayIst()}${i.mailbox ? ` from ${i.mailbox}` : ""}`,
    });
    const n = (await updateRows("touches", `founder_id=eq.${f.id}&channel=eq.email&${OPEN_TOUCH}`, { status: "cancelled", skip_reason: "email bounced" })).length;
    await done({ classification: "bounce" });
    const a = await alert({ kind: "problem", isTest: i.isTest, founderId: f.id, replyId, now, dedupeKey: `bounce:${f.id}`,
      text: `${tag}Bounce: email to ${who} at ${f.email} bounced${i.mailbox ? ` (from ${i.mailbox})` : ""}. Their other emails are cancelled; LinkedIn and X carry on.` });
    return { replyId, kind, cls: null, status: f.status, touchesCancelled: n, alert: a };
  }

  // 9.2 step 1: a real reply. Stop everything at once, before anything slower.
  const cancelled = await stopAllTouches(f.id, `replied on ${i.channel}`);
  if (!AHEAD.includes(f.status)) await updateRows("founders", `id=eq.${f.id}`, { status: "replied", status_reason: `replied on ${i.channel}` });

  // The List-Unsubscribe mailto sends an email whose subject is "unsubscribe" and body may be empty.
  const unsubscribeMail = i.channel === "email" && /^\s*(re:\s*)?unsubscribe\b/i.test(i.subject ?? "");

  // R pressed on the Send Desk with nothing pasted: Abhinav already knows. No phone alert.
  if (!words && !unsubscribeMail) {
    await done({ classification: "other", suggested_answer: null, status_set: "replied" });
    return { replyId, kind, cls: "other", status: AHEAD.includes(f.status) ? f.status : "replied", touchesCancelled: cancelled, alert: "none (marked on the desk)" };
  }

  // 9.2 step 2: classify (code first, then the cheap model).
  const settings = await getSettings();
  let cls: ReplyClass;
  let other: string | null = null;
  let outOfOffice = false;
  if (unsubscribeMail || saysStop(words)) cls = "stop";
  else {
    const spend = new Spend(`reply-${replyId}`, f.id, Number(settings.spend_cap_per_founder_usd ?? 0.6));
    try {
      const r = await chatJson<{ class: string; answer: string | null }>(spend, String(settings.model_research), CLASSIFY_PROMPT,
        `Founder: ${name}, ${f.company} (YC ${f.yc_batch ?? "unknown"})\nPlan page: ${planUrl(f.slug)}\nChannel: ${channelName(i.channel)}\n\nTheir reply:\n"""${words.slice(0, 3000)}"""`,
        { maxTokens: 600, label: "classify reply" });
      if (r.class === "out_of_office") outOfOffice = true;
      cls = (Object.keys(STATUS) as ReplyClass[]).includes(r.class as ReplyClass) ? (r.class as ReplyClass) : "other";
      other = r.answer ?? null;
    } catch {
      cls = "other";
      other = "(Couldn't classify this one automatically: read it and answer in your own words.)";
    }
  }

  // An out-of-office the headers missed: undo the stop, it wasn't a reply.
  if (outOfOffice) {
    await updateRows("touches", `founder_id=eq.${f.id}&status=eq.cancelled&skip_reason=eq.${encodeURIComponent(`replied on ${i.channel}`)}`, { status: "scheduled", skip_reason: null });
    if (!AHEAD.includes(f.status)) await updateRows("founders", `id=eq.${f.id}`, { status: f.status, status_reason: null });
    await updateRows("replies", `id=eq.${replyId}`, { kind: "out_of_office" });
    await done({ classification: "out_of_office" });
    return { replyId, kind: "out_of_office", cls: null, status: f.status, touchesCancelled: 0, alert: "none (not a reply)" };
  }

  // 8.8: the status this class leads to, and the suggested answer.
  const today = todayIst();
  const recheck = recheckDate(f.founder_group, settings, today);
  const pilots = await selectRows("pilots", "select=start_monday&refunded=eq.false");
  const booked: Record<string, number> = {};
  for (const p of pilots) booked[String(p.start_monday)] = (booked[String(p.start_monday)] ?? 0) + 1;
  // A pilot never starts inside the holiday pause: the first one after it starts on the resume Monday.
  const pause = settings.no_cold_email_window as { start: string; end: string; resume: string } | undefined;
  let monday = pilotMonday(today, booked, Number(settings.max_new_pilots_per_week ?? 2));
  if (pause && monday >= pause.start && monday <= pause.end) monday = pilotMonday(addDays(pause.resume, -1), booked, Number(settings.max_new_pilots_per_week ?? 2));
  const answer = answerFor(cls, f, { pilotMonday: monday, booking: (settings.booking_link as string) || null, recheck, other });

  let status = STATUS[cls];
  if (AHEAD.includes(f.status)) status = f.status;
  const patch: Record<string, unknown> = { status, status_reason: `${LABEL[cls]} (${channelName(i.channel)})` };
  // Only a real "not right now" gets a recheck; "we do it ourselves" is left alone (Abhinav, Dec 16).
  if (status === "not_now") patch.recheck_date = cls === "not_now" ? recheck : null;
  await updateRows("founders", `id=eq.${f.id}`, patch);
  if (cls === "stop") await addDoNotContact(f, !!i.isTest);
  await done({ classification: cls, suggested_answer: answer, status_set: status, ...(cls === "stop" ? { handled_by_abhinav: true } : {}) });

  // 9.2 step 3 and 9.3: the alert. Interested is loud; everything else quiet. Stop needs no answer.
  const quote = `"${words.length > 280 ? `${words.slice(0, 277)}...` : words}"`;
  const views = Number(f.page_views ?? 0);
  const plan = views ? `Plan page: opened ${views} time${views === 1 ? "" : "s"}` : "Plan page: not opened yet";
  let text: string;
  let buttons: Button[][] | undefined;
  if (cls === "stop") {
    text = `${tag}🛑 ${who} said stop on ${channelName(i.channel)}\n${quote}\nMoved to do-not-contact. Nothing else goes out. No answer needed.`;
    buttons = [[{ text: "Open thread", url: threadButton(i) }]];
  } else {
    const loud = status === "interested";
    text = [
      `${tag}${loud ? "🔥" : "💬"} ${who} replied on ${channelName(i.channel)}`,
      quote,
      plan,
      `Looks like: ${LABEL[cls]}${cls === "not_now" && status === "not_now" ? ` (recheck ${monthDay(recheck)})` : ""}`,
      "Suggested answer:",
      answer,
    ].join("\n");
    buttons = [
      [{ text: "Open thread", url: threadButton(i) }],
      [{ text: "Interested", data: `s:i:${f.id}` }, { text: "Not now", data: `s:n:${f.id}` }, { text: "Lost", data: `s:l:${f.id}` }],
    ];
  }
  const a = await alert({
    kind: cls === "stop" ? "stop" : status === "interested" ? "reply_loud" : "reply_quiet",
    loud: status === "interested", text, buttons, founderId: f.id, replyId, isTest: i.isTest, now, dedupeKey: `reply:${replyId}`,
  });
  if (a === "sent" || a === "held") await updateRows("replies", `id=eq.${replyId}`, { alerted_at: new Date().toISOString() });
  return { replyId, kind, cls, status, touchesCancelled: cancelled, alert: a };
}

/** Replies the Send Desk R key recorded, still waiting for a classification and an alert. */
export async function processDeskReplies(): Promise<number> {
  const rows = await selectRows("replies", "select=id,founder_id,channel,text,is_test&source=eq.desk&processed_at=is.null&order=received_at.asc&limit=20");
  for (const r of rows) {
    await processReply({
      founderId: r.founder_id as string, channel: r.channel as Channel, text: (r.text as string) ?? null,
      source: "desk", sourceId: String(r.id), replyId: String(r.id), isTest: !!r.is_test,
    });
  }
  return rows.length;
}
