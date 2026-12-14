// Every paid call goes through a Spend. It logs each cost to spend_log and
// stops the founder's run before it can pass the per-founder cap (spec section 6).
// Prices for the per-call tools; OpenRouter reports its own exact cost per call.
// Adapted from the old app's agent/cost.py.

import { insertRows } from "./supabase";

export const EXA_USD_PER_SEARCH = 0.005;      // $5 per 1,000 searches (1-25 results)
export const EXA_USD_PER_PAGE_TEXT = 0.001;   // $1 per 1,000 pages of text
export const FIRECRAWL_USD_PER_PAGE = 0.005;  // ~1 credit per page
export const X_USD_PER_READ = 0.005;          // X API pay-per-use estimate per lookup

export class SpendCapReached extends Error {}

export type Limits = { exaSearches: number; exaPages: number; firecrawlPages: number };

export class Spend {
  total = 0;
  lines: { kind: string; detail: string; usd: number }[] = [];
  used = { exaSearches: 0, exaPages: 0, firecrawlPages: 0, cacheHits: 0 };
  notes: string[] = [];
  constructor(
    readonly runId: string,
    readonly founderId: string | null,
    readonly capUsd: number,
    readonly limits: Limits = { exaSearches: 3, exaPages: 4, firecrawlPages: 2 },
  ) {}

  /** True if one more paid call of this kind fits the per-founder caps. */
  allow(kind: keyof Limits): boolean {
    if (this.used[kind] >= this.limits[kind]) {
      this.notes.push(`Skipped a ${kind} call: per-founder limit of ${this.limits[kind]} reached.`);
      return false;
    }
    this.used[kind]++;
    return true;
  }

  /** Call before every paid request. */
  check(): void {
    if (this.total >= this.capUsd) {
      throw new SpendCapReached(`Spend cap reached: $${this.total.toFixed(3)} of $${this.capUsd.toFixed(2)} for this founder.`);
    }
  }

  async add(kind: string, usd: number, detail = ""): Promise<void> {
    const value = Math.max(Number(usd) || 0, 0);
    this.total += value;
    this.lines.push({ kind, detail, usd: value });
    await insertRows("spend_log", { run_id: this.runId, founder_id: this.founderId, kind, detail: detail.slice(0, 300), usd: value });
  }

  byKind(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const l of this.lines) out[l.kind] = +((out[l.kind] ?? 0) + l.usd).toFixed(5);
    return out;
  }
}
