// Keeps files that passed their test in the preview, so the live app doesn't pay to make them again.
//   node scripts/dev/save-loop-files.mjs once check     (with loop-preview running)
// They arrive as "Passed its test", never as approved.
import { readFileSync, writeFileSync } from "node:fs";
const OUT = "content/loop/files.json", all = JSON.parse(readFileSync(OUT, "utf8"));
for (const word of process.argv.slice(2)) {
  const [g] = await (await fetch(`http://127.0.0.1:54330/rest/v1/loop_giveaways?word=eq.${word}`)).json();
  if (!g || !["ready", "approved"].includes(g.status) || g.tests.at(-1)?.problems.length !== 0) { console.log(`${word}: hasn't passed, not kept`); continue; }
  all[word] = { promise: g.promise, page: g.page, tests: g.tests };
  console.log(`${word}: kept`);
}
writeFileSync(OUT, `${JSON.stringify(all, null, 1)}\n`);
