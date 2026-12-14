// Re-run only the writing and self-check for one founder from its saved research.
// Usage: node --env-file=.env --import tsx scripts/dev/write-only.ts <founderId> [--old-app] [--dry] [--research]
// --research: run the paid research only and stop (to count their quotes before paying for writing).
import { mkdirSync, writeFileSync } from "node:fs";
import { runFounder } from "../../src/pipeline/founder";

const [id, ...flags] = process.argv.slice(2);
const oldApp = flags.includes("--old-app");
const res = await runFounder(id, `dev-${Date.now()}`, {
  writeOnly: !flags.includes("--research"),
  researchOnly: flags.includes("--research"),
  dryRun: flags.includes("--dry"),
  ...(oldApp ? { postMode: "old_app" as const, effort: "minimal", noFixes: true } : {}),
});
mkdirSync("reports", { recursive: true });
const out = `reports/write-only-${id.slice(0, 8)}${oldApp ? "-old-app" : ""}.json`;
writeFileSync(out, JSON.stringify(res, null, 1));
console.log(out, res.status, `$${res.costUsd}`);
