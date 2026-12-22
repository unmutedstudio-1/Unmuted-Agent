// Runs one loop job against the throwaway database. Refuses any other database.
import { makeGiveaway } from "../../src/lib/loop/giveaway";
import { rewriteItem, writeWeek } from "../../src/lib/loop/write";

if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SUPABASE_URL ?? "")) throw new Error("This only runs against the local test database.");
const [job, json] = process.argv.slice(2);
const p = JSON.parse(json ?? "{}");
const r = job === "loop-write" ? await writeWeek(p.week) : job === "loop-rewrite" ? await rewriteItem(p.id, p.note) : await makeGiveaway(p.id, p.note ?? null);
console.log(job, JSON.stringify(r));
