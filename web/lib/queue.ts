import { io } from "next/cache";
import { db } from "./supabase";
import "server-only";

import { SIGNAL_LABEL, type Kind, type Card, type Desk, type ReplyCard, type WarmPerson } from "./types";
export type { Kind, Card, Desk, ReplyCard, WarmPerson } from "./types";

const REPLY_LABEL: Record<string, string> = {
  details: "Yes, send the details", price: "How much?", not_now: "Not right now", in_house: "We do it ourselves",
  how_email: "How did you get my email?", stop: "Not interested / stop", other: "Something else",
};

/** Section 9: every founder who replied and is waiting for an answer, newest reply each. */
async function loadReplies(): Promise<ReplyCard[]> {
  const { data } = await db().from("replies")
    .select("id,founder_id,channel,received_at,text,classification,suggested_answer,processed_at,thread_url,is_test, founders!inner(first_name,last_name,company,yc_batch,photo_url,status,recheck_date,page_views)")
    .eq("kind", "reply").eq("handled_by_abhinav", false).not("founder_id", "is", null)
    .in("founders.status", ["replied", "interested", "not_now"])
    .order("received_at", { ascending: false }).limit(50);
  const seen = new Set<string>();
  const out: ReplyCard[] = [];
  for (const r of (data ?? []) as any[]) {
    if (seen.has(r.founder_id)) continue;
    seen.add(r.founder_id);
    const f = r.founders;
    out.push({
      replyId: r.id, founderId: r.founder_id, firstName: f.first_name, name: [f.first_name, f.last_name].filter(Boolean).join(" "),
      company: f.company, batch: f.yc_batch, photo: f.photo_url, channel: r.channel, receivedAt: r.received_at, text: r.text,
      label: r.classification ? REPLY_LABEL[r.classification] ?? null : null, answer: r.suggested_answer,
      pending: !r.processed_at,
      threadUrl: r.thread_url ?? (r.channel === "linkedin" ? "https://www.linkedin.com/messaging/" : r.channel === "x" ? "https://x.com/messages" : null), status: f.status, recheck: f.recheck_date,
      pageViews: Number(f.page_views ?? 0), test: !!r.is_test,
    });
  }
  // Interested first: they should hear back within the hour (9.2).
  return out.sort((a, b) => Number(b.status === "interested") - Number(a.status === "interested") || a.receivedAt.localeCompare(b.receivedAt));
}

/** 10.1: people who engaged but aren't founders we track, newest first. */
async function loadWarmInbound(): Promise<WarmPerson[]> {
  const { data } = await db().from("warm_inbound")
    .select("id,platform,name,handle,url,signal_kind,draft_dm,seen_at,is_test")
    .eq("status", "open").order("seen_at", { ascending: false }).limit(20);
  return (data ?? []).map((w: any) => ({
    id: w.id, platform: w.platform, name: w.name, handle: w.handle, url: w.url,
    what: SIGNAL_LABEL[w.signal_kind] ?? "showed interest", draft: w.draft_dm, seenAt: w.seen_at, test: !!w.is_test,
  }));
}

const ORDER: Kind[] = ["li_request", "li_message", "x_follow", "x_dm"];
const STOPPED = ["held", "replied", "interested", "call", "pilot_paid", "client", "not_now", "lost", "do_not_contact", "finished"];

export function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function istDayStartUtc(day: string): string {
  return new Date(`${day}T00:00:00+05:30`).toISOString();
}

export async function settingsMap(keys: string[]): Promise<Record<string, any>> {
  const { data } = await db().from("settings").select("key,value").in("key", keys);
  return Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
}

function card(t: any, f: any, notesOn: boolean, warm: boolean): Card | null {
  const first = f.first_name;
  const handle = f.x_handle?.replace(/^@/, "");
  const li = f.linkedin_url;
  const base = {
    touchId: t.id, founderId: f.id, kind: t.kind as Kind, channel: t.channel, day: t.day, warm, test: t.is_test,
    firstName: first, name: [f.first_name, f.last_name].filter(Boolean).join(" "), role: f.role, company: f.company,
    batch: f.yc_batch, headline: f.headline ?? f.company_one_liner, photo: f.photo_url,
  };
  switch (t.kind as Kind) {
    case "li_request": {
      if (!li) return null;
      const note = notesOn ? (t.text ?? f.messages?.li_request?.note ?? null) : null;
      return { ...base, big: `Send LinkedIn request to ${first}`,
        small: note ? "Click Connect, Add a note, paste, Send." : "Click Connect, then Send without a note.",
        button: note ? `Copy note, open ${first}'s profile` : `Open ${first}'s profile`, text: note, url: li, fallbackUrl: null };
    }
    case "li_message": {
      if (!li) return null;
      return { ...base, big: `Message ${first} on LinkedIn`, small: "Click Message, paste, Send. No Message button? Press N.",
        button: `Copy message, open ${first}'s profile`, text: t.text ?? f.messages?.li_message?.text ?? null, url: li, fallbackUrl: null };
    }
    case "x_follow": {
      if (!handle) return null;
      return { ...base, big: `Follow ${first} on X`, small: "Click Follow.", button: `Open ${first} on X`, text: null,
        url: `https://x.com/intent/follow?screen_name=${encodeURIComponent(handle)}`, fallbackUrl: `https://x.com/${handle}` };
    }
    case "x_dm": {
      const text = t.text ?? f.messages?.x_dm?.text ?? null;
      if (!handle || !text) return null;
      const url = f.x_user_id
        ? `https://x.com/messages/compose?recipient_id=${f.x_user_id}&text=${encodeURIComponent(text)}`
        : `https://x.com/${handle}`;
      return { ...base, big: `DM ${first} on X`, small: f.x_user_id ? "Check the message, click Send." : "Click Message, paste, Send.",
        button: `Copy DM, open ${first}'s DMs`, text, url, fallbackUrl: `https://x.com/${handle}` };
    }
  }
}

/** Today's queue, in 7.5 order, cut to the 7.6 daily caps. */
export async function loadDesk(): Promise<Desk> {
  await io();   // today and "last 24 hours" are read fresh on every request
  const today = todayIst();
  const s = await settingsMap(["pause_everything", "send_desk_paused", "cap_linkedin_requests", "cap_x_follows", "cap_x_dms", "linkedin_notes_enabled"]);
  const sb = db();

  const { data: rows } = await sb.from("touches")
    .select("id,founder_id,day,channel,kind,due_date,text,status,is_test, founders!inner(id,first_name,last_name,role,company,company_one_liner,yc_batch,headline,photo_url,linkedin_url,x_handle,x_user_id,signal_score,status,messages)")
    .in("channel", ["linkedin", "x"]).in("status", ["scheduled", "ready"]).lte("due_date", today)
    .not("founders.status", "in", `(${STOPPED.join(",")})`);

  // Real (non-test) actions already done today count against the caps.
  const { data: doneToday } = await sb.from("touches").select("kind").eq("sent_by", "abhinav").eq("is_test", false)
    .gte("sent_at", istDayStartUtc(today));
  const used = (k: string) => (doneToday ?? []).filter((r) => r.kind === k).length;
  const caps = {
    li_request: { cap: Number(s.cap_linkedin_requests ?? 20), used: used("li_request") },
    x_follow: { cap: Number(s.cap_x_follows ?? 20), used: used("x_follow") },
    x_dm: { cap: Number(s.cap_x_dms ?? 10), used: used("x_dm") },
  };

  // Signals (10.1): warm = engaged in the last 24 hours (the block at the top, 7.5). X DMs need a
  // counting signal from the last 14 days. An accepted LinkedIn request isn't interest on its own.
  const ids = [...new Set((rows ?? []).map((r: any) => r.founder_id))];
  const days = Number((await settingsMap(["signal_days"])).signal_days ?? 14);
  const { data: sig } = ids.length
    ? await sb.from("signals").select("founder_id,kind,seen_at").in("founder_id", ids).neq("kind", "li_accepted")
      .gte("seen_at", new Date(Date.now() - days * 86400000).toISOString())
    : { data: [] as any[] };
  const since = Date.now() - 86400000;
  const warm = new Set((sig ?? []).filter((x: any) => new Date(x.seen_at).getTime() >= since).map((x: any) => x.founder_id));
  const engaged = new Set((sig ?? []).map((x: any) => x.founder_id));

  const all = (rows ?? [])
    .filter((t: any) => t.kind !== "x_dm" || t.is_test || engaged.has(t.founder_id))
    .map((t: any) => card(t, t.founders, s.linkedin_notes_enabled === true, warm.has(t.founder_id)))
    .filter((c): c is Card => !!c);

  const score = new Map((rows ?? []).map((t: any) => [t.founder_id, Number(t.founders.signal_score ?? 0)]));
  all.sort((a, b) =>
    Number(b.warm) - Number(a.warm) ||
    ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
    (score.get(b.founderId) ?? 0) - (score.get(a.founderId) ?? 0) ||
    a.name.localeCompare(b.name));

  // Caps: test rows don't count and aren't cut; real rows stop at the cap.
  const left: Record<string, number> = Object.fromEntries(Object.entries(caps).map(([k, v]) => [k, Math.max(0, v.cap - v.used)]));
  const cards = all.filter((c) => {
    if (c.test || !(c.kind in left)) return true;
    if (left[c.kind] <= 0) return false;
    left[c.kind] -= 1;
    return true;
  });

  return { replies: await loadReplies(), warmInbound: await loadWarmInbound(), cards, paused: { everything: s.pause_everything === true, desk: s.send_desk_paused !== false }, caps, today };
}
