// Reply watching through the Gmail API (spec 9.1), read-only. Polled every 2 minutes.
//
// Mailboxes come from the environment, never the database or code:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   the OAuth client
//   GMAIL_MAILBOXES  JSON list: [{"address": "...", "role": "sending" | "agent", "refresh_token": "..."}]
// "sending" = a mailbox the agent sends from: founder replies, bounces, out-of-office.
// "agent"   = the inbox Abhinav's Gmail filter forwards LinkedIn and X notifications to.
// The scope asked for is gmail.readonly: the agent can read, never send, delete or change mail.

import { parseNotice, matchFounder } from "./notifications";
import { normEmail } from "./normalize";
import { processReply } from "./replies";
import { env, insertIgnore, insertRows, selectRows } from "./supabase";
import { alert } from "./telegram";
import { todayIst } from "./dates";

export type Mailbox = { address: string; role: "sending" | "agent"; refresh_token: string };

export function mailboxes(): Mailbox[] {
  const raw = process.env.GMAIL_MAILBOXES;
  if (!raw) return [];
  const list = JSON.parse(raw) as Mailbox[];
  return list.filter((m) => m.address && m.refresh_token && (m.role === "sending" || m.role === "agent"));
}

async function accessToken(m: Mailbox): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"),
      refresh_token: m.refresh_token, grant_type: "refresh_token",
    }),
  });
  const j = (await res.json()) as any;
  if (!res.ok || !j.access_token) throw new Error(`Gmail sign-in for ${m.address} failed: ${j.error_description ?? j.error ?? res.status}`);
  return j.access_token;
}

async function gget(token: string, path: string): Promise<any> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Gmail ${path.split("?")[0]} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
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

/** One poll of one mailbox. Returns what happened to each new message. */
export async function pollMailbox(m: Mailbox): Promise<{ checked: number; handled: string[] }> {
  const token = await accessToken(m);
  const q = m.role === "sending" ? "in:inbox -from:me newer_than:2d" : "newer_than:2d";
  const list = await gget(token, `messages?maxResults=50&q=${encodeURIComponent(q)}`);
  const ids: string[] = (list.messages ?? []).map((x: any) => x.id);
  if (!ids.length) return { checked: 0, handled: [] };
  const seen = new Set((await selectRows("inbox_seen",
    `select=message_id&mailbox=eq.${encodeURIComponent(m.address)}&message_id=in.(${ids.join(",")})`)).map((r) => String(r.message_id)));
  const handled: string[] = [];

  for (const id of ids.filter((x) => !seen.has(x))) {
    const mail = toMail(await gget(token, `messages/${id}?format=full`));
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

    // Agent inbox: LinkedIn and X notifications.
    const n = parseNotice(mail.from, mail.subject, mail.text);
    if (!n) { await markSeen(m.address, id, "not a notice"); continue; }
    const founderId = await matchFounder(n);
    if (n.event === "accepted" || n.event === "follow") {
      await insertRows("signals", {
        founder_id: founderId, raw_handle: founderId ? null : (n.handle ?? n.name),
        kind: n.event === "accepted" ? "li_accepted" : "x_follow_back", source: `${n.platform}_email`, weight: "high",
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

/** Poll every configured mailbox. A mailbox that fails raises one quiet problem alert a day. */
export async function pollAll() {
  const out: Record<string, unknown> = {};
  for (const m of mailboxes()) {
    try {
      out[m.address] = await pollMailbox(m);
    } catch (e) {
      out[m.address] = { error: (e as Error).message };
      await alert({ kind: "problem", dedupeKey: `gmail:${m.address}:${todayIst()}`,
        text: `⚠️ Problem: couldn't read ${m.address} for replies\n${(e as Error).message.slice(0, 300)}` });
    }
  }
  return out;
}
