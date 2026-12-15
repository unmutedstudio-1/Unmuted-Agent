// The nightly batch picker (spec 3, 4.3, 4.4): picks tomorrow's batch of 20 founders.
//
// Priority (spec 3): founders with a signal first (10.1: they replace cold picks, the batch stays
// at 20), then YC W27, then F26. S26 and Spring 2026 "with fresh news" are left out: telling who
// has news needs paid research. Every check here is free: the public YC directory mirror, the
// do-not-contact list, one founder per company, and "sells only to consumers".
//
// Two switches in Settings, both off by default: batch_picker_enabled (picking at all) and
// batch_research_enabled (research the picks right away). Research stays off until early January
// so December costs nothing (Abhinav, Dec 16).

import { createHash, randomBytes } from "node:crypto";
import { nextBatchStart, todayIst, type Ymd } from "./dates";
import { normCompany } from "./normalize";
import { getSettings, inList, insertRows, selectRows, updateRows } from "./supabase";

const DIRECTORY = "https://yc-oss.github.io/api/batches";
const COLD_ORDER = [
  { file: "winter-2027", group: "w27" },
  { file: "fall-2026", group: "f26" },
];

type YcEntry = { slug: string; name: string; website: string; one_liner: string; industry: string; status: string; batch: string };

function slugFor(company: string): string {
  const base = company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "founder";
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return `${base}-${[...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join("")}`;
}

const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

/** Same order every time for one batch day, different across days: no favourites, no repeats. */
const order = (seed: string, slug: string) => createHash("sha1").update(`${seed}:${slug}`).digest("hex");

export type PickResult = {
  start: Ymd;
  status: "off" | "already_picked" | "picked" | "dry_run";
  priority: { id: string; company: string }[];
  cold: { slug: string; company: string; group: string }[];
  newFounderIds: string[];   // rows created or moved into the batch (research these)
  skipped: Record<string, number>;
};

/** Candidates from the YC directory that pass every free check, in pick order. */
async function coldCandidates(start: Ymd, skipped: Record<string, number>) {
  const tracked = new Set(((await selectRows("founders", "select=yc_company_slug&yc_company_slug=not.is.null")) as any[]).map((f) => f.yc_company_slug));
  const dnc = (await selectRows("do_not_contact", "select=company,domain&scope=eq.all")) as any[];
  const dncCompanies = new Set(dnc.map((d) => d.company).filter(Boolean));
  const dncDomains = new Set(dnc.map((d) => d.domain).filter(Boolean));
  const out: (YcEntry & { group: string })[] = [];
  for (const g of COLD_ORDER) {
    const list = (await (await fetch(`${DIRECTORY}/${g.file}.json`)).json()) as YcEntry[];
    const ok = list.filter((c) => {
      const why = tracked.has(c.slug) ? "already tracked"
        : c.status && c.status !== "Active" ? "not active"
        : (c.industry ?? "").toLowerCase() === "consumer" ? "sells only to consumers"
        : dncCompanies.has(normCompany(c.name) ?? "") || dncDomains.has(domainOf(c.website)) ? "do not contact"
        : null;
      if (why) skipped[why] = (skipped[why] ?? 0) + 1;
      return !why;
    });
    ok.sort((a, b) => order(start, a.slug).localeCompare(order(start, b.slug)));
    out.push(...ok.map((c) => ({ ...c, group: g.group })));
  }
  return out;
}

/**
 * Pick the batch for the next batch day. dryRun shows what it would pick and writes nothing.
 * `size` defaults to the batch size in settings (20).
 */
export async function pickBatch(opts: { dryRun?: boolean; today?: Ymd } = {}): Promise<PickResult> {
  const s = await getSettings();
  const today = opts.today ?? todayIst();
  const window = s.no_cold_email_window as { start: string; end: string; resume: string };
  const start = nextBatchStart(today, window);
  const empty = { start, priority: [], cold: [], newFounderIds: [], skipped: {} };
  if (!opts.dryRun && s.batch_picker_enabled !== true) return { ...empty, status: "off" };

  const [batch] = (await selectRows("batches", `select=id,picked_at,size&start_date=eq.${start}`)) as any[];
  if (batch?.picked_at && !opts.dryRun) return { ...empty, status: "already_picked" };
  const size = Number(batch?.size ?? s.batch_size ?? 20);

  // 1. Signal founders not contacted yet, oldest signal first (10.1).
  const priority = ((await selectRows("founders",
    `select=id,company&status=eq.queued&batch_id=is.null&priority_at=not.is.null&order=priority_at.asc&limit=${size}`)) as any[])
    .map((f) => ({ id: String(f.id), company: String(f.company) }));

  // 2. Cold picks fill the rest.
  const skipped: Record<string, number> = {};
  const seen = new Set<string>();
  const cold = (await coldCandidates(start, skipped))
    .filter((c) => { const k = normCompany(c.name) ?? c.slug; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, Math.max(0, size - priority.length));

  const picked = {
    start, priority,
    cold: cold.map((c) => ({ slug: c.slug, company: c.name, group: c.group })),
    skipped,
  };
  if (opts.dryRun) return { ...picked, status: "dry_run", newFounderIds: [] };

  const batchId = batch?.id ?? String((await insertRows("batches", {
    name: new Date(`${start}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }),
    start_date: start, size,
  }))[0].id);
  if (priority.length) await updateRows("founders", `id=in.${inList(priority.map((p) => p.id))}`, { batch_id: batchId });
  const rows = cold.length ? await insertRows("founders", cold.map((c) => ({
    slug: slugFor(c.name), first_name: "(pending)", company: c.name, company_one_liner: c.one_liner, yc_company_slug: c.slug,
    website: c.website || null, company_domain: domainOf(c.website) || null, status: "queued", batch_id: batchId,
    research: { pick: { industry: c.industry, batch: c.batch, group: c.group, picked_for: start } },
  }))) : [];
  await updateRows("batches", `id=eq.${batchId}`, { picked_at: new Date().toISOString() });
  return { ...picked, status: "picked", newFounderIds: [...priority.map((p) => p.id), ...rows.map((r) => String(r.id))] };
}

/**
 * Spec 6.1: a founder held by the self-check is replaced so the batch stays at 20. Picks the next
 * cold candidate for the same batch day. Bounded at twice the batch size, so a bad run can't loop.
 */
export async function pickReplacement(batchId: string): Promise<string | null> {
  const [batch] = (await selectRows("batches", `select=id,start_date,size&id=eq.${batchId}`)) as any[];
  if (!batch) return null;
  const inBatch = (await selectRows("founders", `select=id,status&batch_id=eq.${batchId}`)) as any[];
  const live = inBatch.filter((f) => !["held", "do_not_contact"].includes(f.status)).length;
  if (live >= Number(batch.size) || inBatch.length >= Number(batch.size) * 2) return null;
  const [next] = await coldCandidates(String(batch.start_date), {});
  if (!next) return null;
  const [row] = await insertRows("founders", {
    slug: slugFor(next.name), first_name: "(pending)", company: next.name, company_one_liner: next.one_liner,
    yc_company_slug: next.slug, website: next.website || null, company_domain: domainOf(next.website) || null,
    status: "queued", batch_id: batchId,
    research: { pick: { industry: next.industry, batch: next.batch, group: next.group, picked_for: batch.start_date, replacement: true } },
  });
  return String(row.id);
}
