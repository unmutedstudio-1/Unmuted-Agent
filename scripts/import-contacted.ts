// One-off: load the old app's "already contacted" export into do_not_contact (reason old_agent).
// Usage: npm run import:dnc -- contacted_export.csv
// Safe to re-run: rows already present (same email, LinkedIn, X handle and company) are skipped.

import { readFileSync } from "node:fs";
import { insertRows, selectRows } from "../src/lib/supabase";
import { emailDomain, normCompany, normEmail, normLinkedin, normXHandle } from "../src/lib/normalize";

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const key = (r: Record<string, unknown>) =>
  [r.email, r.linkedin_url, r.x_handle, r.company].map((v) => v ?? "").join("|");

async function main() {
  const path = process.argv[2] ?? "contacted_export.csv";
  const [header, ...lines] = parseCsv(readFileSync(path, "utf8").replace(/^﻿/, ""));
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`CSV is missing column ${name}`);
    return i;
  };
  const C = {
    first: col("first_name"), last: col("last_name"), company: col("company"), email: col("email"),
    linkedin: col("linkedin_url"), x: col("x_handle"), batch: col("yc_batch"),
    status: col("status"), last_contact: col("last_contact_date"),
  };

  const existing = new Set(
    (await selectRows("do_not_contact", "select=email,linkedin_url,x_handle,company&reason=eq.old_agent")).map(key),
  );

  const toInsert: Record<string, unknown>[] = [];
  const failed: { line: number; reason: string; raw: string }[] = [];
  const warnings: string[] = [];
  let skippedExisting = 0;

  lines.forEach((f, i) => {
    const lineNo = i + 2;
    const rawLinkedin = f[C.linkedin]?.trim();
    const rawX = f[C.x]?.trim();
    const row = {
      email: normEmail(f[C.email]),
      domain: emailDomain(f[C.email]),
      linkedin_url: normLinkedin(rawLinkedin),
      x_handle: normXHandle(rawX),
      company: normCompany(f[C.company]),
      person_name: [f[C.first], f[C.last]].map((s) => s?.trim()).filter(Boolean).join(" ") || null,
      reason: "old_agent",
      note: `old app status ${f[C.status] || "?"}; batch ${f[C.batch] || "?"}; last contact ${f[C.last_contact] || "none"}`,
    };
    if (rawLinkedin && !row.linkedin_url) warnings.push(`line ${lineNo}: LinkedIn not recognised: ${rawLinkedin}`);
    if (rawX && !row.x_handle) warnings.push(`line ${lineNo}: X handle not recognised: ${rawX}`);
    if (!row.email && !row.linkedin_url && !row.x_handle && !row.company) {
      failed.push({ line: lineNo, reason: "nothing to match on", raw: f.join(",") });
      return;
    }
    const k = key(row);
    if (existing.has(k)) { skippedExisting++; return; }
    existing.add(k);
    toInsert.push(row);
  });

  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += 100) {
    const chunk = toInsert.slice(i, i + 100);
    try {
      inserted += (await insertRows("do_not_contact", chunk)).length;
    } catch (err) {
      for (const r of chunk) {
        try { inserted += (await insertRows("do_not_contact", r)).length; }
        catch (e) { failed.push({ line: -1, reason: String(e), raw: JSON.stringify(r) }); }
      }
    }
  }

  console.log(JSON.stringify({ csvRows: lines.length, inserted, skippedExisting, failed, warnings }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
