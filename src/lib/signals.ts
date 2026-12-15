// Signal targeting (spec 10.1). Founders who show interest jump the queue.
//
// Sources, all free: LinkedIn and X notification emails under Abhinav's Unmuted/Notifications
// label (accepts, follows, profile views), plan page tracking, and the Send Desk "Add signal" box.
// X likes, quotes and reposts are left out (Abhinav, Dec 16): they need the paid X API.
//
// What a signal does:
// - Founder already in a sequence: their next LinkedIn or X action moves to today (the warm block).
//   A follow-back or an answered reply makes the X DM available now.
// - Founder not contacted yet: priority_at is set, so the nightly picker takes them first.
// - Someone we don't track: a row in warm_inbound with a drafted DM.
// - Signals older than signal_days (14) stop counting.
// Runs inside the hourly reply watcher, so it adds no Trigger.dev runs.

import { chat } from "./llm";
import { normLinkedin, normXHandle } from "./normalize";
import { Spend } from "./spend";
import { getSettings, inList, insertRows, rpc, selectRows, updateRows } from "./supabase";
import { todayIst } from "./dates";

export type Weight = "high" | "medium" | "low";
export const SCORE: Record<Weight, number> = { high: 3, medium: 2, low: 1 };

/** Kinds that count as interest (10.1). li_accepted is tracked for the acceptance rate only. */
export const SIGNAL_KINDS: Record<string, { weight: Weight; label: string; dm: boolean }> = {
  plan_opened_twice: { weight: "high", label: "opened their plan page twice", dm: true },
  plan_minute:       { weight: "high", label: "spent a minute on their plan page", dm: true },
  post_engaged:      { weight: "high", label: "replied to or commented on your post", dm: true },
  x_follow_back:     { weight: "medium", label: "followed you on X", dm: true },
  li_profile_view:   { weight: "medium", label: "viewed your LinkedIn profile", dm: false },
  manual:            { weight: "medium", label: "showed interest", dm: false },
};
export const NOT_A_SIGNAL = new Set(["li_accepted"]);

const STOPPED = ["held", "replied", "interested", "call", "pilot_paid", "client", "not_now", "lost", "do_not_contact", "finished"];

export type SignalInput = {
  kind: string;
  founderId?: string | null;
  platform?: "linkedin" | "x" | null;
  handle?: string | null;     // LinkedIn URL or X handle, for people we don't track
  name?: string | null;
  source: string;
  detail?: string | null;
  url?: string | null;
  isTest?: boolean;
  at?: Date;
};

/** Record one signal. A founder gets a signals row (one per kind per day); anyone else goes to warm_inbound. */
export async function recordSignal(s: SignalInput): Promise<"signal" | "duplicate" | "warm_inbound" | "ignored"> {
  const at = s.at ?? new Date();
  const weight = SIGNAL_KINDS[s.kind]?.weight ?? (s.kind === "li_accepted" ? "low" : "medium");
  if (s.founderId) {
    const dayAgo = new Date(at.getTime() - 86400_000).toISOString();
    const recent = await selectRows("signals",
      `select=id&founder_id=eq.${s.founderId}&kind=eq.${s.kind}&seen_at=gte.${encodeURIComponent(dayAgo)}&limit=1`);
    if (recent.length) return "duplicate";
    await insertRows("signals", {
      founder_id: s.founderId, kind: s.kind, source: s.source, weight, detail: s.detail ?? null, url: s.url ?? null,
      is_test: !!s.isTest, seen_at: at.toISOString(),
    });
    return "signal";
  }
  if (NOT_A_SIGNAL.has(s.kind) || !s.platform) return "ignored";
  const handle = s.platform === "linkedin" ? normLinkedin(s.handle) : normXHandle(s.handle);
  if (!handle) return "ignored";
  const existing = await selectRows("warm_inbound", `select=id,status&platform=eq.${s.platform}&handle=eq.${encodeURIComponent(handle)}`);
  if (existing.length) {
    await updateRows("warm_inbound", `id=eq.${existing[0].id}`, {
      seen_at: at.toISOString(), signal_kind: s.kind, weight,
    });
    return "duplicate";
  }
  await insertRows("warm_inbound", {
    platform: s.platform, handle, name: s.name ?? null,
    url: s.url ?? (s.platform === "linkedin" ? `https://www.${handle}` : `https://x.com/${handle}`),
    signal_kind: s.kind, weight, source: s.source, is_test: !!s.isTest, seen_at: at.toISOString(),
  });
  return "warm_inbound";
}

/** Score = sum of counting signals in the last signal_days days (high 3, medium 2, low 1). */
function scoreOf(rows: any[]): number {
  return rows.filter((r) => !NOT_A_SIGNAL.has(r.kind)).reduce((n, r) => n + (SCORE[r.weight as Weight] ?? 1), 0);
}

/** Act on new signals and keep every founder's signal score current. */
export async function applySignals(now = new Date()) {
  const s = await getSettings();
  const days = Number(s.signal_days ?? 14);
  const since = new Date(now.getTime() - days * 86400_000).toISOString();
  const today = todayIst(now);

  // 1. New signals: pull the next action forward, or mark the founder for the next batch.
  const fresh = (await selectRows("signals",
    `select=id,founder_id,kind,weight&applied_at=is.null&founder_id=not.is.null&seen_at=gte.${encodeURIComponent(since)}&order=seen_at.asc&limit=500`)) as any[];
  let pulled = 0, prioritised = 0;
  const ids = [...new Set(fresh.map((r) => String(r.founder_id)))];
  const founders = ids.length
    ? ((await selectRows("founders", `select=id,status,priority_at,batch_id&id=in.${inList(ids)}`)) as any[])
    : [];
  const contacted = new Set(ids.length
    ? ((await selectRows("touches", `select=founder_id&status=eq.sent&is_test=eq.false&founder_id=in.${inList(ids)}`)) as any[]).map((t) => String(t.founder_id))
    : []);
  for (const f of founders) {
    const mine = fresh.filter((r) => String(r.founder_id) === f.id && !NOT_A_SIGNAL.has(r.kind));
    if (mine.length && !STOPPED.includes(f.status)) {
      if (contacted.has(f.id)) {
        const dm = mine.some((r) => SIGNAL_KINDS[r.kind]?.dm);
        pulled += await rpc<number>("signal_pull_forward", { p_founder: f.id, p_today: today, p_dm: dm });
      } else if (!f.priority_at) {
        await updateRows("founders", `id=eq.${f.id}`, { priority_at: now.toISOString() });
        prioritised++;
      }
    }
  }
  if (fresh.length) await updateRows("signals", `id=in.${inList(fresh.map((r) => String(r.id)))}`, { applied_at: now.toISOString() });

  // 2. Scores: every founder with a counting signal, plus anyone whose old score has expired.
  const live = (await selectRows("signals",
    `select=founder_id,kind,weight&founder_id=not.is.null&seen_at=gte.${encodeURIComponent(since)}`)) as any[];
  const byFounder = new Map<string, any[]>();
  for (const r of live) byFounder.set(String(r.founder_id), [...(byFounder.get(String(r.founder_id)) ?? []), r]);
  const scored = (await selectRows("founders", "select=id,signal_score&signal_score=gt.0")) as any[];
  const all = new Set([...byFounder.keys(), ...scored.map((f) => String(f.id))]);
  const current = new Map(scored.map((f) => [String(f.id), Number(f.signal_score)]));
  let rescored = 0;
  for (const id of all) {
    const score = scoreOf(byFounder.get(id) ?? []);
    if ((current.get(id) ?? 0) === score) continue;
    await updateRows("founders", `id=eq.${id}`, { signal_score: score });
    rescored++;
  }

  // 3. Warm inbound: draft a short DM for each new person (cheap model, about $0.001 each).
  const drafted = await draftWarmDms(s);
  return { fresh: fresh.length, pulled, prioritised, rescored, drafted };
}

/** A short, plain DM for someone who engaged but isn't a founder we track (10.1). */
async function draftWarmDms(s: Record<string, unknown>, limit = 10): Promise<number> {
  const rows = (await selectRows("warm_inbound",
    `select=id,platform,name,handle,signal_kind&status=eq.open&draft_dm=is.null&order=seen_at.asc&limit=${limit}`)) as any[];
  if (!rows.length) return 0;
  const spend = new Spend("warm-inbound", null, 0.05);
  let n = 0;
  for (const r of rows) {
    const what = SIGNAL_KINDS[r.signal_kind]?.label ?? "showed interest";
    const first = String(r.name ?? "").split(" ")[0] || null;
    const system = [
      "You write one short DM from Abhinav, who runs Unmuted, a media team for founders: we decide what a founder should be known for and turn one hour a week of them into short videos and posts.",
      "Rules: 2 or 3 short sentences, under 45 words, plain and friendly, lowercase is fine. No em dashes. No pitch, price, guarantee or link.",
      "Thank them for the specific thing they did, then ask one easy question about what they're working on. Never invent facts about them.",
      "Reply with the DM text only.",
    ].join("\n");
    const user = `Platform: ${r.platform === "x" ? "X" : "LinkedIn"}. Name: ${r.name ?? "unknown"}. What they did: ${what}.${first ? ` Address them as ${first}.` : " You don't know their name: start with 'hey'."}`;
    try {
      const text = (await chat(spend, String(s.model_research), system, user, { maxTokens: 300, label: "warm-dm" })).trim().replace(/—/g, ",");
      if (text) { await updateRows("warm_inbound", `id=eq.${r.id}`, { draft_dm: text.slice(0, 600) }); n++; }
    } catch { break; } // the next hourly run tries again
  }
  return n;
}
