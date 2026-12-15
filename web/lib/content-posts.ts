import "server-only";
import { db } from "./supabase";

// The veto window (13.2a): today's posts still to go and tomorrow's, written at 9 PM the evening before.
// They post on schedule unless Abhinav kills one; a killed slot stays empty.

export type VetoPost = {
  id: string; platform: "x" | "linkedin"; kind: string | null; text: string; status: string; slotAt: string | null;
  note: string | null; error: string | null; url: string | null; test: boolean; canKill: boolean; canRestore: boolean;
};
export type VetoDay = { day: string; label: string; posts: VetoPost[] };
export type Veto = { days: VetoDay[]; writing: boolean; posting: boolean; ideasWaiting: number };

const istDay = (offset = 0) => {
  const d = new Date(Date.now() + offset * 86400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
};

export async function loadVeto(): Promise<Veto> {
  const sb = db();
  const today = istDay(0), tomorrow = istDay(1);
  const { data: set } = await sb.from("settings").select("key,value").in("key", ["content_paused", "content_posting", "pause_everything"]);
  const s = Object.fromEntries((set ?? []).map((r) => [r.key, r.value]));
  const writing = s.pause_everything !== true && s.content_paused === false;
  const posting = writing && s.content_posting === true;
  const { data } = await sb.from("content_posts")
    .select("id,platform,kind,text,status,slot_at,post_day,check_notes,post_error,external_post_id,is_test")
    .eq("origin", "agent").neq("status", "rejected").in("post_day", [today, tomorrow]).order("slot_at", { ascending: true, nullsFirst: false }).order("id");
  const { count } = await sb.from("content_ideas").select("id", { count: "exact", head: true }).is("used_at", null);
  const now = Date.now();
  const toPost = (p: any): VetoPost => {
    const future = !p.slot_at || Date.parse(p.slot_at) > now;
    return {
      id: p.id, platform: p.platform, kind: p.kind, text: p.text ?? "", status: p.status, slotAt: p.slot_at,
      note: p.check_notes, error: p.post_error, test: !!p.is_test,
      url: p.external_post_id ? (p.platform === "x" ? `https://x.com/i/web/status/${p.external_post_id}` : `https://www.linkedin.com/feed/update/${p.external_post_id}/`) : null,
      canKill: p.status === "scheduled" && future, canRestore: p.status === "killed" && future,
    };
  };
  const label = (d: string, rel: string) =>
    `${rel}, ${new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}`;
  const days: VetoDay[] = [
    { day: tomorrow, label: label(tomorrow, "Tomorrow"), posts: (data ?? []).filter((p: any) => p.post_day === tomorrow).map(toPost) },
    { day: today, label: label(today, "Today"), posts: (data ?? []).filter((p: any) => p.post_day === today).map(toPost) },
  ].filter((d) => d.posts.length);
  return { days, writing, posting, ideasWaiting: count ?? 0 };
}
