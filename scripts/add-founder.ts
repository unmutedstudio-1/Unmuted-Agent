// Add a YC company as a founder row ready for research (status queued, no batch).
// Usage: npm run add:founder -- <yc-company-slug> [<yc-company-slug> ...]
// Free: reads only the public YC directory mirror. Prints the new founder ids.

import { randomBytes } from "node:crypto";
import { insertRows, selectRows } from "../src/lib/supabase";

const MIRROR = "https://yc-oss.github.io/api/companies/all.json";

function slugFor(company: string): string {
  const base = company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "founder";
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const rand = [...randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join("");
  return `${base}-${rand}`;
}

async function main() {
  const wanted = process.argv.slice(2);
  if (!wanted.length) throw new Error("Give at least one YC company slug.");
  const all = (await (await fetch(MIRROR)).json()) as any[];
  for (const s of wanted) {
    const c = all.find((x) => x.slug === s);
    if (!c) { console.log(`${s}: not in the YC directory`); continue; }
    const existing = await selectRows("founders", `select=id,status&yc_company_slug=eq.${s}`);
    if (existing.length) { console.log(`${s}: already added (${existing[0].id}, ${existing[0].status})`); continue; }
    const [row] = await insertRows("founders", {
      slug: slugFor(c.name), first_name: "(pending)", company: c.name, company_one_liner: c.one_liner,
      yc_company_slug: s, website: c.website || null, status: "queued",
      research: { pick: { industry: c.industry, batch: c.batch, picked_for: "step 2 test" } },
    });
    console.log(`${s}: ${row.id} (${row.slug})`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
