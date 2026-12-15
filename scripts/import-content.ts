// One-time copy of the old app's content material into Supabase (Abhinav, Dec 16):
//   the know-how bank (content/knowhow.json) and the posts it already published (content/old-posts.json),
//   so the new writer builds on the same tactics and never repeats an old post's angle.
// Safe to run twice: know-how is matched on its old id, old posts on their X/LinkedIn post id.
//   npm run import:content
import { readFileSync } from "node:fs";
import { insertRows, selectRows } from "../src/lib/supabase";

const knowhow = JSON.parse(readFileSync("content/knowhow.json", "utf8")) as any[];
const have = new Set(((await selectRows("knowhow", "select=old_id&old_id=not.is.null")) as any[]).map((r) => r.old_id));
const newK = knowhow.filter((k) => !have.has(k.id)).map((k) => ({
  old_id: k.id, text: k.text, why: k.why ?? null, quote: k.quote ?? null, source_url: k.source_url ?? null,
  source_title: k.source_title ?? null, origin: ["research", "mine", "memo"].includes(k.origin) ? k.origin : "research", used: Number(k.used ?? 0),
}));
if (newK.length) await insertRows("knowhow", newK);
console.log(`Know-how: ${newK.length} added, ${have.size} already here.`);

const old = (JSON.parse(readFileSync("content/old-posts.json", "utf8")) as any[]).filter((p) => p.posted_at && p.body);
const seen = new Set(((await selectRows("content_posts", "select=external_post_id&origin=eq.old_app")) as any[]).map((r) => r.external_post_id));
const rows = old.filter((p) => !seen.has(String(p.posted_id ?? `old-${p.id}`))).map((p) => ({
  platform: p.platform === "linkedin" ? "linkedin" : "x",
  kind: "other",
  text: p.body,
  status: "posted",
  origin: "old_app",
  external_post_id: String(p.posted_id ?? `old-${p.id}`),
  posted_at: new Date(String(p.posted_at).replace(" ", "T") + (String(p.posted_at).includes("+") || String(p.posted_at).endsWith("Z") ? "" : "Z")).toISOString(),
  post_day: String(p.day ?? p.posted_at).slice(0, 10),
  hook_type: p.hook_type ?? null,
}));
if (rows.length) await insertRows("content_posts", rows);
console.log(`Old posts: ${rows.length} added (${old.length} published in the old app).`);
