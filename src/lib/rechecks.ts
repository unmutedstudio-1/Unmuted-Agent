// Not-now rechecks (8.8): on a founder's recheck date the Today page shows a short check-back
// message for Abhinav to send himself. The cheap model drafts it once, at the morning ping.
// It never sends anything; nothing here touches a mailbox, LinkedIn or X.

import { AFTER_DEMO_DAY_BANS, AI_WORDS, OFFER_BANS } from "./checks";
import { chatJson } from "./llm";
import { Spend } from "./spend";
import { getSettings, selectRows, updateRows } from "./supabase";
import { todayIst, type Ymd } from "./dates";

const has = (t: string, w: string) => new RegExp(`(?<![a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(t);

/** Why a drafted check-back can't be used as written, or null when it's fine. */
export function recheckProblem(text: string, afterDemoDay: boolean): string | null {
  if (!text.trim()) return "empty";
  if (/[–—]/.test(text)) return "dash";
  if ((text.match(/\S+/g) ?? []).length > 70) return "too long";
  for (const w of [...AI_WORDS, ...OFFER_BANS]) if (has(text, w)) return `"${w}"`;
  if (afterDemoDay) for (const r of AFTER_DEMO_DAY_BANS) if (r.test(text)) return "fundraising wording after Demo Day";
  return null;
}

/** The plain fallback when the model's draft breaks a rule. */
export function fallbackRecheck(first: string, company: string): string {
  return `Hi ${first}, you said to check back around now, so here I am. Still worth mapping out what ${company} could be known for? Happy to send it over, or leave it if the timing's still off.\n\nAbhinav`;
}

/** Drafts a check-back for every founder whose recheck date has come and who has no draft yet. */
export async function draftRechecks(today: Ymd = todayIst()): Promise<{ drafted: number; costUsd: number }> {
  const due = (await selectRows("founders",
    `select=id,first_name,company,founder_group,slug&status=eq.not_now&recheck_date=lte.${today}&recheck_draft=is.null`)) as any[];
  if (!due.length) return { drafted: 0, costUsd: 0 };
  const s = await getSettings();
  const spend = new Spend(`rechecks-${today}`, null, 0.1);
  for (const f of due) {
    const reply = ((await selectRows("replies",
      `select=channel,text,received_at,thread_url&founder_id=eq.${f.id}&kind=eq.reply&order=received_at.desc&limit=1`)) as any[])[0];
    const opens = new Set(((await selectRows("plan_events",
      `select=session&founder_id=eq.${f.id}&owner=eq.false&kind=eq.open`)) as any[]).map((e) => e.session)).size;
    const afterDemoDay = f.founder_group !== "w27";
    let text = "";
    try {
      const r = await chatJson<{ message: string }>(spend, String(s.model_research),
        [
          "You write a short check-back message from Abhinav (Unmuted, a media team for YC founders) to a founder who said \"not right now\" a few weeks ago and asked him to check back.",
          "Plain text, 2 to 4 short sentences, under 60 words, then sign off as Abhinav on its own line.",
          "Warm, direct, no pressure. Refer to what they said if it helps. No links. No em or en dashes, no semicolons, no exclamation marks, no emoji.",
          "Don't restate the offer or price. Don't say \"just following up\" or \"bumping this\".",
          afterDemoDay ? "They are past Demo Day: never mention Demo Day, investors, a round, raising or fundraising." : "They are in YC W27, before Demo Day.",
          "Return JSON: {\"message\": string}.",
        ].join("\n"),
        [
          `Founder: ${f.first_name}, ${f.company}.`,
          reply ? `They replied on ${reply.channel} on ${String(reply.received_at).slice(0, 10)}: "${String(reply.text ?? "").slice(0, 600)}"` : "Their reply text isn't saved.",
          opens ? `They opened their plan page ${opens} time${opens === 1 ? "" : "s"}.` : "They haven't opened their plan page.",
        ].join("\n"),
        { maxTokens: 300, label: "recheck" });
      text = String(r?.message ?? "").trim();
    } catch { /* falls back below */ }
    if (recheckProblem(text, afterDemoDay)) text = fallbackRecheck(f.first_name, f.company);
    await updateRows("founders", `id=eq.${f.id}`, { recheck_draft: text });
  }
  return { drafted: due.length, costUsd: spend.total };
}
