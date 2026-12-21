// Free mailbox warm-up (Abhinav, Dec 15). No paid tool.
// The sending mailboxes send short, natural, plain-text emails to each other and to
// abhinav@unmutedstudio.com, and some get a reply. 2 a day per mailbox on Dec 16, ramping to about
// 10 a day by Dec 31, then held there. Any that land in spam are moved to the inbox and marked
// Not spam, and inbox versus spam is logged per day for the morning ping.
//
// Safety: warm-up only ever emails addresses on the agent's own Workspace domains (the mailboxes
// table plus warmup_extra_recipients), never influensal.com, never a founder.
import { addDays, todayIst, type Ymd } from "./dates";
import { gmailApi, workspaceToken } from "./google";
import { chatJson } from "./llm";
import { buildRaw } from "./mime";
import { Spend } from "./spend";
import { getSettings, insertRows, selectRows, updateRows } from "./supabase";

const READ_SEND = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"];
const MODIFY = ["https://www.googleapis.com/auth/gmail.modify"];
const DAY_START_MIN = 10 * 60 + 30; // 10:30 IST
const DAY_END_MIN = 18 * 60 + 30;   // 18:30 IST

export type WarmupEvent = { id: number; at: Date; kind: "new" | "reply"; from: string; to: string; parentId?: number };

const istAt = (day: Ymd, minutes: number) =>
  new Date(`${day}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00+05:30`);

/** New warm-up emails per mailbox on `day`: 2 on the start day, straight line up to the target. */
export function perBoxForDay(day: Ymd, start: Ymd, full: Ymd, target: number): number {
  if (day < start) return 0;
  const span = Math.max(1, (Date.parse(full) - Date.parse(start)) / 86_400_000);
  const n = (Date.parse(day) - Date.parse(start)) / 86_400_000;
  return Math.min(target, Math.round(2 + ((target - 2) * Math.min(n, span)) / span));
}

/** Everyone in the warm-up, checked against the own-domain rule. */
export async function participants(): Promise<{ senders: string[]; recipients: string[] }> {
  const s = await getSettings();
  const senders = ((await selectRows("mailboxes", "select=address&order=address")) as any[]).map((b) => String(b.address).toLowerCase());
  const extra = (Array.isArray(s.warmup_extra_recipients) ? s.warmup_extra_recipients : []).map((a: unknown) => String(a).toLowerCase());
  const own = new Set(senders.map((a) => a.split("@")[1]).concat("unmutedstudio.com"));
  const recipients = [...new Set([...senders, ...extra])].filter((a) => own.has(a.split("@")[1]) && !/influensal/i.test(a));
  return { senders: senders.filter((a) => !/influensal/i.test(a)), recipients };
}

/** Today's plan: each sender's new emails spread over 10:30 to 18:30 IST to varied recipients,
 *  plus replies 25 to 110 minutes after some of them. Random, so no two days look the same. */
export function planDay(day: Ymd, senders: string[], recipients: string[], perBox: number, replyShare: number, rnd = Math.random): WarmupEvent[] {
  const events: WarmupEvent[] = [];
  const span = DAY_END_MIN - DAY_START_MIN;
  for (const from of senders) {
    const others = recipients.filter((r) => r !== from);
    if (!others.length) continue;
    const slots = Array.from({ length: perBox }, (_, i) => DAY_START_MIN + Math.floor(((i + rnd()) * span) / perBox));
    slots.forEach((m, i) => events.push({ id: events.length, at: istAt(day, m), kind: "new", from, to: others[(i + Math.floor(rnd() * others.length)) % others.length] }));
  }
  const news = events.length;
  for (let i = 0; i < news; i++) {
    const e = events[i];
    if (rnd() >= replyShare) continue;
    const at = new Date(e.at.getTime() + (25 + Math.floor(rnd() * 85)) * 60_000);
    if (at > istAt(day, DAY_END_MIN + 60)) continue;
    events.push({ id: events.length, at, kind: "reply", from: e.to, to: e.from, parentId: e.id });
  }
  return events.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const TOPICS = [
  "moving a call to later in the week", "a podcast episode worth a listen", "notes from a client call",
  "the content calendar for January", "a good founder post spotted on LinkedIn", "lunch plans", "a doc that needs a quick look",
  "feedback on a video edit", "a book recommendation", "the holiday schedule", "a hook idea for a post",
  "a question about an invoice", "thanks for yesterday's help", "a tool that saves time on editing", "a quick status check",
];

const FALLBACK_NEW = [
  { subject: "quick one", body: "Hey,\n\nAre we still on for the call Thursday? Happy to push it if that works better for you.\n\nAbhinav" },
  { subject: "that episode", body: "Hi,\n\nListened to the episode you mentioned. The part about writing hooks first was useful. Thanks for sending it.\n\nAbhinav" },
  { subject: "january plan", body: "Hey,\n\nPutting the January plan together this week. Anything you want on it before I send it round?\n\nAbhinav" },
  { subject: "edit notes", body: "Hi,\n\nWatched the cut. The first 5 seconds work. I'd trim the middle a little. Otherwise good to go.\n\nAbhinav" },
];
const FALLBACK_REPLY = ["Sounds good, thanks!", "Got it, will take a look today.", "Perfect, works for me.", "Thanks, appreciate it.", "Yes, let's do that."];

const clean = (s: string) => s.replace(/[–—]/g, ",").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "").trim();

/** One short natural email, written by the cheap model; a fixed fallback if that fails. */
async function writeNew(spend: Spend, model: string, from: string, to: string): Promise<{ subject: string; body: string }> {
  const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
  try {
    const r = await chatJson<{ subject: string; body: string }>(spend, model,
      "You write short, natural work emails between colleagues at a small media studio. Plain text, 2 to 4 short sentences, casual and specific, no links, no sales language, no emoji, no em dashes. Sign off as Abhinav. Return JSON: {\"subject\": string (2 to 5 words, lowercase is fine), \"body\": string}.",
      `Write one email from ${from} to ${to} about: ${topic}.`, { maxTokens: 300, label: "warmup" });
    if (r?.subject && r?.body) return { subject: clean(r.subject).slice(0, 80), body: clean(r.body) };
  } catch { /* fall through */ }
  return FALLBACK_NEW[Math.floor(Math.random() * FALLBACK_NEW.length)];
}

async function writeReply(spend: Spend, model: string, original: string): Promise<string> {
  try {
    const r = await chatJson<{ body: string }>(spend, model,
      "You reply to a short work email from a colleague. Plain text, 1 or 2 short sentences, casual, no links, no emoji, no em dashes. Sign off as Abhinav. Return JSON: {\"body\": string}.",
      `The email:\n${original}`, { maxTokens: 200, label: "warmup" });
    if (r?.body) return clean(r.body);
  } catch { /* fall through */ }
  return `${FALLBACK_REPLY[Math.floor(Math.random() * FALLBACK_REPLY.length)]}\n\nAbhinav`;
}

/** The thread an email belongs to in `token`'s own mailbox. Gmail thread ids differ per mailbox, so the
 *  sender's thread id never works for the person replying. Null when it hasn't arrived. */
async function threadInMailbox(token: string, rfcMessageId: string): Promise<string | null> {
  const q = encodeURIComponent(`rfc822msgid:${rfcMessageId.replace(/[<>]/g, "")}`);
  return (await gmailApi(token, `messages?includeSpamTrash=true&q=${q}`)).messages?.[0]?.threadId ?? null;
}

/** Sends one planned event and logs it. Replies go in the same thread with the right headers. */
export async function sendEvent(day: Ymd, e: WarmupEvent, parent: { id: number; subject: string; body: string; thread_id: string; rfc_message_id: string } | null, spend: Spend, model: string): Promise<any> {
  const { recipients } = await participants();
  if (!recipients.includes(e.to.toLowerCase()) || /influensal/i.test(e.from + e.to)) throw new Error(`warm-up refused: ${e.to} is not a warm-up address`);
  const msg = e.kind === "reply" && parent
    ? { subject: /^re:/i.test(parent.subject) ? parent.subject : `Re: ${parent.subject}`, body: await writeReply(spend, model, parent.body) }
    : await writeNew(spend, model, e.from, e.to);
  const row: Record<string, unknown> = { day, kind: e.kind, from_mailbox: e.from, to_address: e.to, subject: msg.subject, body: msg.body, reply_to_id: parent?.id ?? null };
  try {
    const token = await workspaceToken(e.from, READ_SEND);
    const raw = buildRaw({ fromName: "Abhinav", from: e.from, to: e.to, subject: msg.subject, body: msg.body,
      inReplyTo: parent?.rfc_message_id, references: parent?.rfc_message_id ? [parent.rfc_message_id] : undefined });
    // No thread found: the reply headers alone still thread it for the person receiving it.
    const threadId = parent?.rfc_message_id ? await threadInMailbox(token, parent.rfc_message_id) : null;
    const sent = await gmailApi(token, "messages/send", { method: "POST", body: { raw: Buffer.from(raw).toString("base64url"), ...(threadId ? { threadId } : {}) } });
    const meta = await gmailApi(token, `messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`);
    Object.assign(row, { gmail_id: sent.id, thread_id: sent.threadId, sent_at: new Date().toISOString(),
      rfc_message_id: (meta.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === "message-id")?.value ?? null });
  } catch (err) {
    row.error = (err as Error).message.slice(0, 500);
  }
  return (await insertRows("warmup_log", row))[0];
}

/** Finds each of the day's emails in the recipient's mailbox. Spam ones are moved to the inbox and
 *  marked Not spam (needs the gmail.modify scope in Workspace domain-wide delegation). */
export async function checkPlacement(day: Ymd): Promise<{ inbox: number; spam: number; missing: number; rescued: number; rescueErrors: number }> {
  const rows = (await selectRows("warmup_log", `select=id,to_address,rfc_message_id&day=eq.${day}&error=is.null&placement=is.null&rfc_message_id=not.is.null`)) as any[];
  for (const r of rows) {
    let placement = "missing", rescued = false, rescueError: string | null = null;
    try {
      const token = await workspaceToken(r.to_address, READ_SEND);
      const q = encodeURIComponent(`rfc822msgid:${String(r.rfc_message_id).replace(/[<>]/g, "")}`);
      const id = (await gmailApi(token, `messages?includeSpamTrash=true&q=${q}`)).messages?.[0]?.id;
      if (id) {
        const labels: string[] = (await gmailApi(token, `messages/${id}?format=minimal`)).labelIds ?? [];
        placement = labels.includes("SPAM") ? "spam" : "inbox";
        if (placement === "spam") {
          try {
            const mod = await workspaceToken(r.to_address, MODIFY);
            await gmailApi(mod, `messages/${id}/modify`, { method: "POST", body: { removeLabelIds: ["SPAM"], addLabelIds: ["INBOX"] } });
            rescued = true;
          } catch (err) { rescueError = (err as Error).message.slice(0, 300); }
        }
      }
    } catch (err) { rescueError = (err as Error).message.slice(0, 300); }
    await updateRows("warmup_log", `id=eq.${r.id}`, { placement, rescued, rescue_error: rescueError, checked_at: new Date().toISOString() });
  }
  return daySummary(day);
}

export async function daySummary(day: Ymd) {
  const rows = (await selectRows("warmup_log", `select=placement,rescued,rescue_error,error&day=eq.${day}`)) as any[];
  return {
    inbox: rows.filter((r) => r.placement === "inbox").length,
    spam: rows.filter((r) => r.placement === "spam").length,
    missing: rows.filter((r) => r.placement === "missing").length,
    rescued: rows.filter((r) => r.rescued).length,
    rescueErrors: rows.filter((r) => r.rescue_error).length,
    sendErrors: rows.filter((r) => r.error).length,
    sent: rows.filter((r) => !r.error).length,
  };
}

/** One line for the morning ping about yesterday's warm-up. */
export async function warmupLine(today = todayIst()): Promise<string | null> {
  const y = addDays(today, -1);
  const s = await daySummary(y);
  if (!s.sent && !s.sendErrors) return null;
  const parts = [`${s.sent} sent`, `${s.inbox} inbox`, `${s.spam} spam`];
  if (s.missing) parts.push(`${s.missing} not found`);
  if (s.spam) parts.push(s.rescued === s.spam ? "all moved to inbox" : `${s.rescued} of ${s.spam} moved to inbox`);
  if (s.sendErrors) parts.push(`${s.sendErrors} failed to send`);
  return `Warm-up yesterday: ${parts.join(", ")}`;
}
