import "server-only";
import { io } from "next/cache";
import { db } from "./supabase";
import { stageOf, batchLabel, type Stage } from "./stages";

// Read-only loaders for Contacted, the Founder page, Replies and Review. Every number comes
// from the existing tables; test rows (is_test) never count.

export type ContactedRow = {
  slug: string; name: string; company: string; batch: string; stage: Stage; stageLabel: string; note?: string;
  lastAt: string; lastChannel: string; views: number;
};

/** Contacted: founders with at least one real touch sent, newest contact first. */
export async function loadContacted(q: string, stage: string): Promise<{ rows: ContactedRow[]; total: number }> {
  await io();
  const sb = db();
  const { data: sent } = await sb.from("touches").select("founder_id,channel,sent_at")
    .eq("status", "sent").eq("is_test", false).not("sent_at", "is", null).order("sent_at", { ascending: false }).limit(5000);
  const last = new Map<string, { at: string; channel: string }>();
  for (const t of (sent ?? []) as any[]) if (!last.has(t.founder_id)) last.set(t.founder_id, { at: t.sent_at, channel: t.channel });
  const ids = [...last.keys()];
  if (!ids.length) return { rows: [], total: 0 };

  const founders: any[] = [], opens: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const [{ data: f }, { data: o }] = await Promise.all([
      sb.from("founders").select("id,slug,first_name,last_name,company,founder_group,status").in("id", chunk),
      sb.from("plan_events").select("founder_id").eq("kind", "open").eq("owner", false).in("founder_id", chunk),
    ]);
    founders.push(...(f ?? [])); opens.push(...(o ?? []));
  }
  const views = new Map<string, number>();
  for (const o of opens) views.set(o.founder_id, (views.get(o.founder_id) ?? 0) + 1);

  const all: ContactedRow[] = founders.map((f) => {
    const s = stageOf(f.status);
    const l = last.get(f.id)!;
    return {
      slug: f.slug, name: [f.first_name, f.last_name].filter(Boolean).join(" ") || f.company, company: f.company,
      batch: batchLabel(f.founder_group), stage: s.stage, stageLabel: s.label, note: s.note,
      lastAt: l.at, lastChannel: l.channel, views: views.get(f.id) ?? 0,
    };
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt));

  const needle = q.trim().toLowerCase();
  const rows = all.filter((r) => (!stage || r.stage === stage) && (!needle || `${r.name} ${r.company}`.toLowerCase().includes(needle)));
  return { rows, total: all.length };
}

export type Visit = { at: string; seconds: number | null; scroll: number | null; clicks: string[] };

/** The Founder page: everything about one founder. */
export async function loadFounder(slug: string) {
  await io();
  const sb = db();
  const { data: f } = await sb.from("founders").select("*").eq("slug", slug).maybeSingle();
  if (!f) return null;
  const [{ data: touches }, { data: signals }, { data: replies }, { data: events }] = await Promise.all([
    sb.from("touches").select("day,channel,kind,due_date,status,sent_at,sent_by,skip_reason,text,subject,is_test,arm").eq("founder_id", f.id)
      .order("day").order("due_date"),
    sb.from("signals").select("kind,weight,source,detail,url,seen_at,is_test").eq("founder_id", f.id).order("seen_at", { ascending: false }),
    sb.from("replies").select("id,channel,kind,received_at,text,classification,suggested_answer,handled_by_abhinav,thread_url,subject,is_test")
      .eq("founder_id", f.id).order("received_at", { ascending: false }),
    sb.from("plan_events").select("session,kind,detail,seconds,scroll_pct,at").eq("founder_id", f.id).eq("owner", false).order("at"),
  ]);
  const bySession = new Map<string, Visit>();
  for (const e of (events ?? []) as any[]) {
    const v: Visit = bySession.get(e.session) ?? { at: e.at, seconds: null, scroll: null, clicks: [] };
    if (e.kind === "leave") { v.seconds = Math.max(v.seconds ?? 0, e.seconds ?? 0); v.scroll = Math.max(v.scroll ?? 0, e.scroll_pct ?? 0); }
    if (e.kind === "copy" || e.kind === "button") v.clicks.push(`${e.kind === "copy" ? "copied" : "clicked"} ${e.detail ?? ""}`.trim());
    bySession.set(e.session, v);
  }
  const visits = [...bySession.values()].sort((a, b) => b.at.localeCompare(a.at));
  return { f: f as any, touches: (touches ?? []) as any[], signals: (signals ?? []) as any[], replies: (replies ?? []) as any[], visits };
}

export type InboxRow = {
  id: string; slug: string | null; name: string; company: string; channel: string; at: string; text: string | null;
  label: string | null; answer: string | null; handled: boolean; threadUrl: string | null; test: boolean; status: string | null;
};
const LABEL: Record<string, string> = {
  details: "Yes, send the details", price: "How much?", not_now: "Not right now", in_house: "We do it ourselves",
  how_email: "How did you get my email?", stop: "Not interested / stop", other: "Something else",
};

/** Replies: every reply in one inbox (bounces and out-of-office are left out). */
export async function loadInbox(show: string): Promise<{ rows: InboxRow[]; waiting: number }> {
  await io();
  const sb = db();
  let q = sb.from("replies").select("id,channel,received_at,text,classification,suggested_answer,handled_by_abhinav,thread_url,is_test,from_address, founders(slug,first_name,last_name,company,status)")
    .eq("kind", "reply").order("received_at", { ascending: false }).limit(300);
  if (show === "waiting") q = q.eq("handled_by_abhinav", false);
  if (show === "handled") q = q.eq("handled_by_abhinav", true);
  const [{ data }, { count }] = await Promise.all([
    q, sb.from("replies").select("id", { count: "exact", head: true }).eq("kind", "reply").eq("handled_by_abhinav", false),
  ]);
  const rows = ((data ?? []) as any[]).map((r) => ({
    id: r.id, slug: r.founders?.slug ?? null,
    name: [r.founders?.first_name, r.founders?.last_name].filter(Boolean).join(" ") || r.from_address || "Unknown sender",
    company: r.founders?.company ?? "", channel: r.channel, at: r.received_at, text: r.text,
    label: r.classification ? LABEL[r.classification] ?? r.classification : null, answer: r.suggested_answer,
    handled: !!r.handled_by_abhinav, threadUrl: r.thread_url, test: !!r.is_test, status: r.founders?.status ?? null,
  }));
  return { rows, waiting: count ?? 0 };
}

/** Review: founders the self-check held, newest first. */
export async function loadHeld() {
  await io();
  const { data } = await db().from("founders")
    .select("id,slug,first_name,last_name,company,founder_group,status_reason,hook,hook_source_url,checks,messages,assets,cost_usd,researched_at,updated_at")
    .eq("status", "held").order("updated_at", { ascending: false }).limit(100);
  return (data ?? []) as any[];
}
