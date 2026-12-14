// Write a readable report of researched founders to reports/ (kept out of git: it holds
// personal data). Usage: npm run report -- [founder ids...]  (no ids = every researched founder)

import { mkdirSync, writeFileSync } from "node:fs";
import { inList, selectRows } from "../src/lib/supabase";

const ids = process.argv.slice(2);
const filter = ids.length ? `&id=in.${inList(ids)}` : "&researched_at=not.is.null";
const rows = await selectRows("founders", `select=*${filter}&order=created_at`);
const spend = await selectRows("spend_log", "select=founder_id,kind,usd");

const L: string[] = [`# Research pipeline results (${new Date().toISOString().slice(0, 16)} UTC)`, ""];
let total = 0;
for (const f of rows as any[]) {
  const s = spend.filter((x) => x.founder_id === f.id);
  const byKind: Record<string, number> = {};
  for (const x of s) byKind[String(x.kind)] = (byKind[String(x.kind)] ?? 0) + Number(x.usd);
  total += Number(f.cost_usd);
  const a = f.assets ?? {}, m = f.messages ?? {}, plan = a.plan ?? {};
  L.push(`## ${f.first_name} ${f.last_name ?? ""}, ${f.role ?? ""} at ${f.company} (${f.yc_batch})`, "");
  L.push(`**Status: ${f.status}**${f.status_reason ? `  \nReason: ${f.status_reason}` : ""}`, "");
  L.push(`Cost: $${Number(f.cost_usd).toFixed(4)} total (${Object.entries(byKind).map(([k, v]) => `${k} $${v.toFixed(4)}`).join(", ")})`, "");
  L.push(`Email: ${f.email ?? "none"} (${f.email_status}, ${f.email_source ?? ""}) · LinkedIn: ${f.linkedin_url ?? "none"} · X: ${f.x_handle ? "@" + f.x_handle : "none"} (user id ${f.x_user_id ?? "n/a"}, last post ${f.x_last_post_date ?? "n/a"}) · LinkedIn last post: ${f.linkedin_last_post_date ?? "none found"} · Time zone: ${f.timezone ?? "unknown"}`, "");
  L.push(`Post mode: ${a.post_mode ?? "full"} · Email 1 quote: ${a.email_quote ? `"${a.email_quote}"` : "none (paraphrase used)"}`, "");
  L.push(`Hook: ${f.hook ?? "(none)"}  \nSource: ${f.hook_source_url ?? ""}`, "");
  if (plan.header) L.push(`### Plan page content`, `**${plan.header}**  \n${plan.known_for ?? ""}`, "");
  L.push(`### What you'd be known for`, ...(a.topics ?? []).map((t: any) => t.their_line ? `- ${t.topic}  \n  _their line (${t.from_id}):_ "${t.their_line}"` : `- ${t.topic}`), "");
  L.push(`### Who it reaches`, ...(a.audience ?? []).map((x: any) => `- **${x.who}** (${x.where}): ${x.needs}`), "");
  L.push(`### Video ideas`, ...(a.video_ideas ?? []).map((v: any, i: number) => `${i + 1}. **${v.hook}**  \n   ${v.covers} _(${(v.ids ?? []).join(", ")})_`), "");
  L.push(`### Posts`, ...(a.posts ?? []).flatMap((p: any, i: number) => [`**Post ${i + 1}** _(${(p.ids ?? []).join(", ")}, ${(p.text.match(/\S+/g) ?? []).length} words${p.quote_id ? `, anchored on ${p.quote_id}: "${p.quote}"` : ""})_`, "", p.text, ""]));
  if (plan.timeline) L.push(`### Your two weeks`, `Kit ships ${plan.timeline.kit_ships} · first recording ${plan.timeline.first_recording} · first live ${plan.timeline.first_live} · recap ${plan.timeline.recap} · rolls into Unmuted 90 ${plan.timeline.rolls_over}`, "");
  L.push(`### Messages (section 8)`);
  for (const [k, v] of Object.entries(m) as [string, any][]) {
    const text = v.body ?? v.text ?? v.note ?? null;
    L.push(`**${k}** (day ${v.day}, due ${v.due})${v.skip ? ` — skipped: ${v.skip}` : ""}${v.subject ? `  \nSubject sent: ${v.subject}  \n_Report only, not sent: test variant B for the learning loop would be "${v.subject_b}"_` : ""}`, "", text ? "```\n" + text + "\n```" : "_(no text)_", "");
  }
  L.push(`### Self-check`);
  (f.checks?.attempts ?? []).forEach((att: any, i: number) => {
    L.push(`${att.step === "draft" ? "First draft" : `After ${att.step} (changed: ${(att.changed ?? []).join(", ") || "nothing"}${att.refused?.length ? `; refused, not flagged: ${att.refused.join(", ")}` : ""})`}:`, ...att.checks.map((c: any) => `- ${c.pass ? "PASS" : "FAIL"} ${c.check}${c.detail ? `: ${c.detail}` : ""}`), "");
  });
  L.push(`### Facts (${(f.facts ?? []).length})`, ...(f.facts ?? []).map((x: any) => `- ${x.id} [${x.about}] ${x.text} <${x.source_url}>`), "");
  const vs = f.research?.voice_samples ?? [];
  L.push(`### Their own words (${vs.length})`, ...vs.map((q: any) => `- ${q.id} "${q.text}" (${q.where}${q.date ? ", " + q.date : ""}) <${q.source_url}>`), "");
  if (f.research?.meta?.notes?.length) L.push(`### Research notes`, ...f.research.meta.notes.map((n: string) => `- ${n}`), "");
  L.push("---", "");
}
const researched = (rows as any[]).filter((f) => Number(f.cost_usd) > 0);
L.splice(2, 0, `Founders: ${rows.length} · total cost $${total.toFixed(4)} · average per researched founder $${(total / Math.max(researched.length, 1)).toFixed(4)}`, "");
mkdirSync("reports", { recursive: true });
const out = `reports/founders-${new Date().toISOString().slice(0, 10)}.md`;
writeFileSync(out, L.join("\n"));
console.log(out);
