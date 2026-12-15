// Reply watching through the Gmail API (spec 9.1), read-only. Polled once an hour.
//
// Two sources (Abhinav, Dec 14: no agent inbox):
// - Sending mailboxes: the ones added in Settings (mailboxes table), read through the Workspace service
//   account. Founder replies, bounces and out-of-office land here.
// - Abhinav's own Gmail: LinkedIn and X notification emails, which his Gmail filters label
//   "Unmuted/Notifications". The agent signs in read-only and only ever searches that label.
//   It never reads, changes or deletes anything else.

import { recordSignal } from "./signals";
import { parseNotice, matchFounder } from "./notifications";
import { normEmail } from "./normalize";
import { processReply } from "./replies";
import { insertIgnore, insertRows, selectRows, updateRows } from "./supabase";
import { alert } from "./telegram";
import { todayIst } from "./dates";
import { gmailApi, hasServiceAccount, refreshedToken, workspaceToken } from "./google";

/** The only Gmail search ever run on Abhinav's own mailbox. */
export const NOTIFY_LABEL = "Unmuted/Notifications";
export const NOTIFY_QUERY = "label:unmuted-notifications newer_than:2d";
/** What a sending mailbox is searched for: anything new that isn't ours, inbox or spam. */
const SENDING_QUERY = "{in:inbox in:spam} -from:me newer_than:2d";

export type Source = { address: string; role: "sending" | "notifications" };

/** Every source that is connected. Sending mailboxes are read even while paused: a reply always counts. */
export async function sources(): Promise<Source[]> {
  const out: Source[] = [];
  if (hasServiceAccount()) {
    for (const m of await selectRows("mailboxes", "select=address&order=address")) out.push({ address: String(m.address), role: "sending" });
  }
  if (process.env.GMAIL_NOTIFY_ADDRESS && process.env.GMAIL_NOTIFY_REFRESH_TOKEN) {
    out.push({ address: process.env.GMAIL_NOTIFY_ADDRESS, role: "notifications" });
  }
  return out;
}

async function tokenFor(src: Source): Promise<string> {
  return src.role === "sending"
    ? workspaceToken(src.address)
    : refreshedToken(process.env.GMAIL_NOTIFY_REFRESH_TOKEN ?? "", src.address);
}

export type Mail = {
  id: string; threadId: string; from: string; to: string; subject: string;
  headers: Record<string, string>; text: string;
};

function decode(data?: string): string {
  return data ? Buffer.from(data, "base64url").toString("utf8") : "";
}
function stripHtml(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n");
}
function bodyText(part: any): string {
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (p: any) => {
    if (!p) return;
    if (p.mimeType === "text/plain" && p.body?.data) plain.push(decode(p.body.data));
    else if (p.mimeType === "text/html" && p.body?.data) html.push(decode(p.body.data));
    (p.parts ?? []).forEach(walk);
  };
  walk(part);
  return plain.length ? plain.join("\n") : stripHtml(html.join("\n"));
}

export function toMail(m: any): Mail {
  const headers: Record<string, string> = {};
  for (const h of m.payload?.headers ?? []) headers[String(h.name).toLowerCase()] = String(h.value);
  return {
    id: m.id, threadId: m.threadId, from: headers.from ?? "", to: headers.to ?? "", subject: headers.subject ?? "",
    headers, text: bodyText(m.payload),
  };
}

const address = (from: string) => normEmail((from.match(/<([^>]+)>/)?.[1] ?? from).trim());
const threadLink = (mailbox: string, threadId: string) =>
  `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#all/${threadId}`;

/** Which founder an email is from: our own thread first, then their address, then (for a bounce)
 *  the address that failed. */
async function founderForMail(mail: Mail): Promise<string | null> {
  const t = await selectRows("touches", `select=founder_id&gmail_thread_id=eq.${encodeURIComponent(mail.threadId)}&limit=1`);
  if (t.length) return String(t[0].founder_id);
  const from = address(mail.from);
  if (from) {
    const f = await selectRows("founders", `select=id&email=ilike.${encodeURIComponent(from)}`);
    if (f.length === 1) return String(f[0].id);
  }
  const failed = mail.text.match(/(?:Final-Recipient:\s*rfc822;\s*|wasn't delivered to |could not be delivered to |delivery to the following recipient[s]? failed[^\n]*\n\s*)<?([^\s<>@]+@[^\s<>]+\.[a-z]{2,})/i)?.[1];
  if (failed) {
    const f = await selectRows("founders", `select=id&email=ilike.${encodeURIComponent(normEmail(failed) ?? failed)}`);
    if (f.length === 1) return String(f[0].id);
  }
  return null;
}

async function markSeen(mailbox: string, id: string, outcome: string) {
  await insertIgnore("inbox_seen", [{ mailbox, message_id: id, outcome }], "mailbox,message_id");
}

/** One poll of one source. Returns what happened to each new message. */
export async function pollSource(m: Source): Promise<{ checked: number; handled: string[] }> {
  const token = await tokenFor(m);
  const q = m.role === "sending" ? SENDING_QUERY : NOTIFY_QUERY;
  const list = await gmailApi(token, `messages?maxResults=50&q=${encodeURIComponent(q)}`);
  const ids: string[] = (list.messages ?? []).map((x: any) => x.id);
  if (!ids.length) return { checked: 0, handled: [] };
  const seen = new Set((await selectRows("inbox_seen",
    `select=message_id&mailbox=eq.${encodeURIComponent(m.address)}&message_id=in.(${ids.join(",")})`)).map((r) => String(r.message_id)));
  const handled: string[] = [];

  for (const id of ids.filter((x) => !seen.has(x))) {
    const mail = toMail(await gmailApi(token, `messages/${id}?format=full`));
    if (m.role === "sending") {
      const founderId = await founderForMail(mail);
      if (!founderId) { await markSeen(m.address, id, "not a founder"); continue; }
      const r = await processReply({
        founderId, channel: "email", text: mail.text, source: "gmail", sourceId: id, mailbox: m.address,
        from: mail.from, subject: mail.subject, headers: mail.headers, threadUrl: threadLink(m.address, mail.threadId),
      });
      await markSeen(m.address, id, `${r.kind}${r.cls ? `:${r.cls}` : ""}`);
      handled.push(`${mail.subject} -> ${r.kind}${r.cls ? ` (${r.cls})` : ""}`);
      continue;
    }

    // Abhinav's Gmail, "Unmuted/Notifications" label only: LinkedIn and X notifications.
    const n = parseNotice(mail.from, mail.subject, mail.text);
    if (!n) { await markSeen(m.address, id, "not a notice"); continue; }
    const founderId = await matchFounder(n);
    if (n.event === "accepted" || n.event === "follow" || n.event === "profile_view") {
      const kind = n.event === "accepted" ? "li_accepted" : n.event === "follow" ? "x_follow_back" : "li_profile_view";
      await recordSignal({
        kind, founderId, platform: n.platform, handle: n.platform === "x" ? n.handle : null, name: n.name,
        source: `${n.platform}_email`, detail: mail.subject,
      });
      await markSeen(m.address, id, `signal:${n.event}`);
      handled.push(`${n.platform} ${n.event}: ${n.name ?? n.handle}${founderId ? "" : " (no founder matched)"}`);
      continue;
    }
    const r = await processReply({
      founderId, channel: n.platform, text: n.text, source: "notification", sourceId: id, mailbox: m.address,
      from: n.handle ? `@${n.handle}` : n.name, subject: mail.subject,
      threadUrl: n.platform === "linkedin" ? "https://www.linkedin.com/messaging/" : "https://x.com/messages",
    });
    await markSeen(m.address, id, `${n.platform}:${n.event}:${r.cls ?? r.kind}`);
    handled.push(`${n.platform} ${n.event} from ${n.name ?? n.handle} -> ${r.cls ?? r.kind}`);
  }
  return { checked: ids.length, handled };
}

/** Poll every connected source. A source that fails raises one quiet problem alert a day. */
export async function pollAll() {
  const out: Record<string, unknown> = {};
  for (const m of await sources()) {
    try {
      out[m.address] = await pollSource(m);
      if (m.role === "sending") await updateRows("mailboxes", `address=eq.${encodeURIComponent(m.address)}`, { last_check_at: new Date().toISOString(), last_check_error: null });
    } catch (e) {
      out[m.address] = { error: (e as Error).message };
      if (m.role === "sending") await updateRows("mailboxes", `address=eq.${encodeURIComponent(m.address)}`, { last_check_at: new Date().toISOString(), last_check_error: (e as Error).message.slice(0, 300) });
      await alert({ kind: "problem", dedupeKey: `gmail:${m.address}:${todayIst()}`,
        text: `⚠️ Problem: couldn't read ${m.address} for replies\n${(e as Error).message.slice(0, 300)}` });
    }
  }
  return out;
}
