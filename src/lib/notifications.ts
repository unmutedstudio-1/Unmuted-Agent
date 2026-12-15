// LinkedIn and X notification emails (spec 9.1) under the Unmuted/Notifications label in Abhinav's
// own Gmail. We read who did what, match the founder, and hand real messages to processReply.
// Accepted invites, follow-backs and profile views are signals (section 10), not replies.

import { normXHandle } from "./normalize";
import { selectRows } from "./supabase";

export type NoticeEvent = "message" | "accepted" | "follow" | "reply" | "mention" | "profile_view";
export type Notice = {
  platform: "linkedin" | "x";
  event: NoticeEvent;
  name: string | null;       // "Matt Gapp", or just "Matt" when that's all LinkedIn gives
  handle: string | null;     // X handle, lowercase, no @
  text: string | null;       // the message preview, when the email carries one
};

/** The original sender of a message, even when it arrived as a manual forward. */
export function originalFrom(from: string, body: string): string {
  const fwd = body.match(/-{3,}\s*Forwarded message\s*-{3,}[\s\S]{0,400}?From:\s*(.+)/i);
  return (fwd?.[1] ?? from).trim();
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

function preview(body: string, name: string | null): string | null {
  // LinkedIn and X put the message right under the sender's name; take the first real line after it.
  const lines = body.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  const start = name ? lines.findIndex((l) => l.toLowerCase().startsWith(name.toLowerCase())) : -1;
  const skip = /^(view|reply|see|open|unsubscribe|help|you are receiving|this email|©|linkedin|x corp|twitter|\.\.\.|https?:)/i;
  for (const l of lines.slice(start + 1)) {
    if (skip.test(l) || l.length < 2) continue;
    if (name && l.toLowerCase().startsWith(name.toLowerCase())) continue;
    return l.slice(0, 1000);
  }
  return null;
}

/** Read one notification email. Returns null for anything that isn't a LinkedIn or X notice we use. */
export function parseNotice(from: string, subject: string, body: string): Notice | null {
  const sender = originalFrom(from, body).toLowerCase();
  const subj = clean(subject.replace(/^(fwd?|fw):\s*/i, ""));

  if (/linkedin\.com/.test(sender)) {
    let m = subj.match(/^(.+?) (?:has )?accepted your invitation/i);
    if (m) return { platform: "linkedin", event: "accepted", name: clean(m[1]), handle: null, text: null };
    m = subj.match(/^(.+?), start a conversation with your new connection/i);
    if (m) return { platform: "linkedin", event: "accepted", name: clean(m[1]), handle: null, text: null };
    // 10.1: profile views are a medium signal. "Someone at Acme" and "N people" carry no name: skipped.
    m = subj.match(/^your profile was viewed by (.+)$/i) ?? subj.match(/^(.+?)(?: and \d+ others?)? (?:just )?viewed your profile/i);
    if (m && !/^(someone|\d+ people|people)\b/i.test(clean(m[1]))) {
      return { platform: "linkedin", event: "profile_view", name: clean(m[1]), handle: null, text: null };
    }
    m = subj.match(/^(?:new message from |you have a new message from )(.+)$/i)
      ?? subj.match(/^(.+?) (?:just )?(?:sent you a (?:new )?message|messaged you)/i)
      ?? subj.match(/^(.+?) replied to your (?:message|invitation)/i);
    if (m) {
      const name = clean(m[1]);
      return { platform: "linkedin", event: "message", name, handle: null, text: preview(body, name) };
    }
    return null;
  }

  if (/(^|[@.])(x|twitter)\.com/.test(sender)) {
    const handle = normXHandle((subj.match(/@([A-Za-z0-9_]{1,15})/) ?? body.match(/@([A-Za-z0-9_]{1,15})/))?.[1] ?? null);
    const name = clean((subj.match(/^(.+?) \(@/) ?? subj.match(/^(.+?) (?:sent you|followed you|replied to|mentioned you|is now following)/i))?.[1] ?? "") || null;
    const n = name && !name.startsWith("@") ? name : null;
    if (/sent you a direct message|sent you a (new )?message|new direct message/i.test(subj)) return { platform: "x", event: "message", name: n, handle, text: preview(body, n ?? (handle ? `@${handle}` : null)) };
    if (/followed you|is now following you|new follower/i.test(subj)) return { platform: "x", event: "follow", name: n, handle, text: null };
    if (/replied to (your|you)/i.test(subj)) return { platform: "x", event: "reply", name: n, handle, text: preview(body, n ?? (handle ? `@${handle}` : null)) };
    if (/mentioned you/i.test(subj)) return { platform: "x", event: "mention", name: n, handle, text: preview(body, n ?? (handle ? `@${handle}` : null)) };
    return null;
  }
  return null;
}

/** Find the founder a notice is about: X handle first, then full name, then a unique first name
 *  among founders we've actually touched on that channel. Ambiguous means no match. */
export async function matchFounder(n: Notice): Promise<string | null> {
  if (n.handle) {
    const r = await selectRows("founders", `select=id&x_handle=ilike.${encodeURIComponent(n.handle)}`);
    if (r.length === 1) return String(r[0].id);
  }
  if (!n.name) return null;
  const parts = n.name.split(" ").filter(Boolean);
  const first = parts[0];
  const last = parts.slice(1).join(" ");
  if (last) {
    const r = await selectRows("founders", `select=id&first_name=ilike.${encodeURIComponent(first)}&last_name=ilike.${encodeURIComponent(last)}`);
    if (r.length === 1) return String(r[0].id);
  }
  // First name only: just founders with a sent touch on this channel.
  const channel = n.platform;
  const r = (await selectRows("touches",
    `select=founder_id,founders!inner(first_name)&channel=eq.${channel}&status=eq.sent&founders.first_name=ilike.${encodeURIComponent(first)}`)) as any[];
  const ids = [...new Set(r.map((x) => x.founder_id))];
  return ids.length === 1 ? String(ids[0]) : null;
}
