// Builds the Send Desk queue (spec 7.5, 7.6). Runs daily at send_desk_ready_time.
// It only writes touch rows; Abhinav does every LinkedIn and X action himself.
import { getSettings, insertIgnore, selectRows, updateRows, inList } from "./supabase";
import { todayIst } from "./dates";
import { assignArms, ELEMENT_KIND, runningExperiment, winningVariants, withVariants, type Arm } from "./experiments";

const KINDS = [
  { kind: "li_request", channel: "linkedin", text: (m: any) => m.li_request?.note ?? null },
  { kind: "x_follow", channel: "x", text: () => null },
  { kind: "li_message", channel: "linkedin", text: (m: any) => m.li_message?.text ?? null },
  { kind: "x_dm", channel: "x", text: (m: any) => m.x_dm?.text ?? null },
] as const;

export type QueueResult = { created: number; rolled: number; dropped: number; frozen: boolean; today: string };

export async function buildDeskQueue(): Promise<QueueResult> {
  const today = todayIst();
  const s = await getSettings();

  // 1. Every LinkedIn and X touch of every written, active founder, dated from their messages.
  // A running X DM or LinkedIn message test (10.4) gives each new founder version A or B.
  const founders = (await selectRows("founders",
    `select=id,company,founder_group,linkedin_url,x_handle,messages&status=in.${inList(["queued", "active"])}&messages=not.is.null`)) as any[];
  const exp = await runningExperiment();
  const won = await winningVariants();
  const tested = exp && ["x_dm", "li_message"].includes(ELEMENT_KIND[exp.element]) ? exp : null;
  let arms = new Map<string, Arm>();
  if (tested && founders.length) {
    const kind = ELEMENT_KIND[tested.element];
    const has = new Set(((await selectRows("touches", `select=founder_id&kind=eq.${kind}&founder_id=in.${inList(founders.map((f) => f.id))}`)) as any[]).map((t) => String(t.founder_id)));
    arms = await assignArms(tested, founders.filter((f) => f.messages?.[kind]?.due && !has.has(f.id)).map((f) => ({ id: f.id, group: f.founder_group })));
  }
  // LinkedIn-only blocks (Dec 15): founders the old app imported but never contacted get no LinkedIn actions.
  const liUrls = founders.map((f) => f.linkedin_url).filter(Boolean);
  const liBlocked = new Set(liUrls.length ? ((await selectRows("do_not_contact",
    `select=linkedin_url&scope=in.(all,linkedin)&linkedin_url=in.${inList(liUrls)}`)) as any[]).map((r) => r.linkedin_url) : []);
  const rows: Record<string, unknown>[] = [];
  for (const f of founders) {
    for (const k of KINDS) {
      const m = f.messages?.[k.kind];
      if (!m || m.skip || !m.due || !m.day) continue;
      if (k.channel === "linkedin" && (!f.linkedin_url || liBlocked.has(f.linkedin_url))) continue;
      if (k.channel === "x" && !f.x_handle) continue;
      const arm = tested && ELEMENT_KIND[tested.element] === k.kind ? arms.get(f.id) ?? null : null;
      const text = k.text(f.messages);
      rows.push({
        founder_id: f.id, day: m.day, channel: k.channel, kind: k.kind, due_date: m.due,
        text: text ? withVariants(text, f.company, null, k.kind, won, tested, arm) : text,
        target_url: k.channel === "linkedin" ? f.linkedin_url : `https://x.com/${String(f.x_handle).replace(/^@/, "")}`,
        status: "scheduled",
        ...(arm && tested ? { experiment_id: tested.id, arm } : {}),
      });
    }
  }
  const created = (await insertIgnore("touches", rows, "founder_id,kind,day")).length;

  // 2. Roll-over (7.6): unfinished actions move to today once; day 1 actions that roll twice are dropped.
  // While the desk or everything is paused, nothing rolls or drops: the queue keeps its place.
  const frozen = s.pause_everything === true || s.send_desk_paused !== false;
  let rolled = 0, dropped = 0;
  if (!frozen) {
    const late = (await selectRows("touches",
      `select=id,day,rolled_count&channel=in.${inList(["linkedin", "x"])}&status=in.${inList(["scheduled", "ready"])}&due_date=lt.${today}&is_test=eq.false`)) as any[];
    const limit = Number(s.send_desk_rollover_limit ?? 1);
    for (const t of late) {
      if (t.day === 1 && t.rolled_count >= limit) {
        await updateRows("touches", `id=eq.${t.id}`, { status: "cancelled", skip_reason: "rolled twice (day 1)" });
        dropped++;
      } else {
        await updateRows("touches", `id=eq.${t.id}`, { due_date: today, rolled_count: t.rolled_count + 1 });
        rolled++;
      }
    }
  }
  return { created, rolled, dropped, frozen, today };
}
