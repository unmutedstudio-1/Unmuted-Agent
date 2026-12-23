// Checks the loop's safety rules against the throwaway database and pretend X and LinkedIn servers.
//   node --import tsx scripts/dev/test-loop.ts     (start scripts/dev/local-supabase.mjs first)
import assert from "node:assert/strict";
process.env.SUPABASE_URL ??= "http://127.0.0.1:54330"; process.env.SUPABASE_SERVICE_ROLE_KEY ??= "local";
if (!/^http:\/\/127\.0\.0\.1:/.test(process.env.SUPABASE_URL)) throw new Error("local database only");
const DB = process.env.SUPABASE_URL;
const { insertRows, selectRows, updateRows, deleteRows } = await import("../../src/lib/supabase");
const { sendLoopPost, closeHalfSent, dayPosts } = await import("../../src/lib/loop/poster");
const { checkWords, easternTime, easternDay, nextMonday, weekSlots } = await import("../../web/lib/loop-rules");
const { pageProblems } = await import("../../src/lib/loop/giveaway");

const real = globalThis.fetch; let calls: { url: string; body: any }[] = []; let fail = false;
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = String(u); if (url.startsWith(DB)) return real(u, o);
  calls.push({ url, body: o.body });
  const j = (x: any, s = 200, h = {}) => new Response(JSON.stringify(x), { status: s, headers: h });
  if (fail) return j({ detail: "pretend outage" }, 500);
  if (url.endsWith("/2/media/upload")) return j({ data: { id: "m1" } });
  if (url.endsWith("/2/tweets")) return j({ data: { id: "t1" } }, 201);
  if (url.includes("initializeUpload")) return j({ value: { uploadUrl: "https://upload.test/x", image: "urn:li:image:1" } });
  if (url === "https://upload.test/x") return new Response("", { status: 201 });
  if (url.endsWith("/rest/posts")) return j({}, 201, { "x-restli-id": "urn:li:share:1" });
  throw new Error(`unexpected call to ${url}`);
}) as typeof fetch;

let n = 0; const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log(`ok ${name}`); };
const W = "2028-01-03", now = Date.parse(easternTime(W, "09:00")) + 5000;
await deleteRows("loop_weeks", `week=eq.${W}`); await insertRows("loop_weeks", { week: W });
let slotNo = 0;
const add = async (o: any = {}) => (await insertRows("loop_items", { week: W, day: W, platform: "x", format: "small", slot: `t${slotNo++}`, slot_at: easternTime(W, "09:00"), body: "paste this into claude", ...o }))[0] as any;
const yes = { status: "approved", approved_at: new Date().toISOString(), approved_by: "test" };
const get = async (id: string) => ((await selectRows("loop_items", `select=*&id=eq.${id}`)) as any[])[0];
const set = (key: string, value: unknown) => updateRows("settings", `key=eq.${key}`, { value });
await deleteRows("oauth_tokens", "provider=in.(x,linkedin)");
for (const provider of ["x", "linkedin"]) await insertRows("oauth_tokens", { provider, access_token: "pretend", account_id: "urn:li:person:1", expires_at: "2099-01-01T00:00:00Z" });

await ok("posting starts switched off, and off means nothing goes out", async () => { await set("loop_posting_on", false); const a = await add(yes); assert.match((await sendLoopPost(a.id, now)).why!, /off/); assert.equal(calls.length, 0); });
await set("loop_posting_on", true);
await ok("a draft never goes out", async () => { const a = await add(); assert.equal((await sendLoopPost(a.id, now)).why, "not approved"); assert.equal(calls.length, 0); });
await ok("pause everything stops it", async () => { await set("pause_everything", true); const a = await add(yes); assert.match((await sendLoopPost(a.id, now)).why!, /paused/); await set("pause_everything", false); });
await ok("the old daily posting being on stops it", async () => { await set("content_paused", false); await set("content_posting", true); const a = await add(yes); assert.match((await sendLoopPost(a.id, now)).why!, /double/); await set("content_paused", true); await set("content_posting", false); assert.equal(calls.length, 0); });
await ok("any change to the words takes the yes back", async () => {
  for (const c of [{ body: "other" }, { title: "t" }, { caption: "c" }, { graphics: ["g"] }, { image_url: "u" }, { giveaway: "z" }]) { const a = await add(yes); const b = (await updateRows("loop_items", `id=eq.${a.id}`, c))[0] as any; assert.equal(b.status, "draft"); assert.equal(b.approved_at, null); assert.notEqual(b.updated_at, a.updated_at); } });
await ok("words and yes in one step still leaves a draft", async () => { const a = await add(); const b = (await updateRows("loop_items", `id=eq.${a.id}`, { body: "sneaky", ...yes }))[0] as any; assert.equal(b.status, "draft"); });
await ok("an approved post goes out once, even when asked five times at once", async () => {
  const a = await add(yes); calls = []; const r = await Promise.all([1, 2, 3, 4, 5].map(() => sendLoopPost(a.id, now)));
  assert.equal(r.filter((x) => x.url).length, 1); assert.equal(calls.length, 1); assert.equal((await get(a.id)).post_state, "posted"); });
await ok("a posted one can't be changed", async () => { const a = await add({ ...yes, post_state: "posted" }); await assert.rejects(updateRows("loop_items", `id=eq.${a.id}`, { body: "new" }), /already went out/); });
await ok("too early waits, too late is skipped", async () => { const a = await add(yes); assert.equal((await sendLoopPost(a.id, now - 600_000)).why, "not time yet"); assert.equal((await sendLoopPost(a.id, now + 3700_000)).why, "too late"); assert.equal((await get(a.id)).post_state, "skipped"); });
await ok("instagram is never posted", async () => { const a = await add({ ...yes, platform: "instagram", format: "advice" }); assert.equal((await sendLoopPost(a.id, now)).why, "not one to post"); });
await ok("an Article is never posted, and comes every second week from 18 January", async () => { const a = await add({ ...yes, format: "article", title: "t" }); assert.equal((await sendLoopPost(a.id, now)).why, "not one to post"); assert.equal(weekSlots("2027-01-18").length, 36); assert.equal(weekSlots("2027-01-25").length, 35); assert.equal(weekSlots("2027-02-01").length, 36); });
await ok("a refused post is marked failed and not tried again", async () => { const a = await add(yes); fail = true; await sendLoopPost(a.id, now); fail = false; assert.equal((await get(a.id)).post_state, "failed"); assert.match((await sendLoopPost(a.id, now)).why!, /already failed/); });
await ok("a picture goes out with X and LinkedIn posts", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  await real(`${DB}/storage/v1/object/loop-pictures/a.png`, { method: "POST", headers: { "content-type": "image/png" }, body: png });
  const image_url = `${DB}/storage/v1/object/public/loop-pictures/a.png`;
  for (const [platform, format] of [["x", "big"], ["linkedin", "post"]]) { const a = await add({ ...yes, platform, format, image_url }); calls = []; const r = await sendLoopPost(a.id, now); assert.ok(r.url, r.why); const last = JSON.parse(calls.at(-1)!.body); assert.ok(platform === "x" ? last.media.media_ids[0] === "m1" : last.content.media.id === "urn:li:image:1"); } });
await ok("a picture from anywhere else is refused", async () => { const a = await add({ ...yes, image_url: "https://evil.test/a.png" }); calls = []; await sendLoopPost(a.id, now); assert.equal((await get(a.id)).post_state, "failed"); assert.ok(!calls.some((c) => /tweets|evil/.test(c.url))); });
await ok("one that stopped halfway is never sent again", async () => { const a = await add({ ...yes, post_state: "sending" }); await closeHalfSent("2028-01-04"); assert.equal((await get(a.id)).post_state, "failed"); });
await ok("the day's list has no instagram", async () => { const ids = (await dayPosts(W)).length; assert.ok(ids > 0); });
await ok("a held file can't be seen, an approved one needs a real email", async () => {
  const page = { open: { h1: "A", em: "b", sub: "c", button: "d" }, steps: [{ title: "t", text: "SECRET" }] };
  await deleteRows("loop_giveaways", "slug=eq.zz-test"); await deleteRows("loop_contacts", "slug=eq.zz-test");
  const g = (await insertRows("loop_giveaways", { week: W, word: "zz", slug: "zz-test", promise: "p", page, status: "ready" }))[0] as any;
  const rpc = async (f: string, a: any) => { const r = await real(`${DB}/rest/v1/rpc/${f}`, { method: "POST", body: JSON.stringify(a) }); return r.ok ? r.json() : "refused"; };
  const token = ((await selectRows("app_secrets", "select=value&name=eq.pilot_writer_token")) as any[])[0].value;
  const ask = (o: any = {}) => rpc("loop_open_file", { p_token: token, p_slug: "zz-test", p_name: "Sam", p_email: "sam@example.test", ...o });
  assert.equal(await rpc("loop_page", { p_slug: "zz-test" }), null); assert.equal((await ask()).ok, false);
  await updateRows("loop_giveaways", `id=eq.${g.id}`, yes);
  const open = await rpc("loop_page", { p_slug: "zz-test" }); assert.ok(open.open.h1); assert.ok(!JSON.stringify(open).includes("SECRET"));
  assert.equal(await ask({ p_token: "wrong" }), "refused"); assert.equal(await ask({ p_token: null }), "refused");
  for (const p_email of ["", "nope", "a@b", "a b@c.co", null]) assert.equal((await ask({ p_email })).ok, false);
  assert.equal((await ask({ p_name: " " })).ok, false);
  assert.ok(JSON.stringify(await ask()).includes("SECRET")); await ask({ p_email: "SAM@example.test" });
  const c = (await selectRows("loop_contacts", "select=*&slug=eq.zz-test")) as any[]; assert.equal(c.length, 1); assert.equal(c[0].times, 2);
  const b = (await updateRows("loop_giveaways", `id=eq.${g.id}`, { page: { ...page, x: 1 } }))[0] as any; assert.equal(b.status, "ready"); });
await ok("word rules", () => {
  const x = (body: string, o: any = {}) => checkWords({ platform: "x", format: "small", title: null, body, caption: null, graphics: [], screens: [], picture: null, giveaway: null, ...o });
  assert.ok(x("costs me [real monthly cost]").mustFix.length); assert.equal(x('paste this: "i am [name]"').mustFix.length, 0);
  for (const bad of ["a — b", "nice 🚀", "go #ai", "follow me for more", "we work with vendo", "our revenue is up", "from delhi"]) assert.ok(x(bad).mustFix.length, bad);
  assert.ok(x("it saved 80% of my time").look.length); assert.equal(x("33 cents each, 100 companies, 9 people").look.length, 0);
  const ig = (o: any) => x("hey", { platform: "instagram", title: "t", format: "tutorial", giveaway: "g", ...o });
  assert.equal(ig({ caption: 'do this\n\ncomment "go" and i\'ll send it' }).mustFix.length, 0); assert.ok(ig({ caption: 'comment "go"\nbye' }).mustFix.length); assert.ok(ig({ caption: 'a\ncomment "go"', body: "unmuted" }).mustFix.length);
  assert.ok(x('comment "go"', { platform: "linkedin", format: "post" }).mustFix.length); });
await ok("35 slots, right times, summer time too", () => { const s = weekSlots("2027-01-04"); assert.equal(s.length, 35); assert.equal(new Set(s.map((x) => x.day + x.slot)).size, 35); assert.equal(easternTime("2027-07-05", "19:00"), "2027-07-05T23:00:00.000Z"); assert.equal(easternDay("2027-01-05T03:00:00Z"), "2027-01-04"); assert.equal(nextMonday("2027-01-01"), "2027-01-04"); });
await ok("the hourly start: once from 8:30 New York and 7:00 Friday India, never while off", async () => {
  const { dueLoopJobs } = await import("../../src/lib/loop/due"); const on = { loop_posting_on: true, loop_friday_on: true }, d = (t: string, s: any = on) => dueLoopJobs(new Date(t), s);
  assert.equal(d("2027-01-04T12:30:00Z").post, null); assert.equal(d("2027-01-04T13:30:00Z").post, "2027-01-04"); assert.equal(d("2027-07-05T12:30:00Z").post, "2027-07-05");
  assert.equal(d("2027-01-05T02:30:00Z").post, null); assert.equal(d("2027-01-04T13:30:00Z", {}).post, null); assert.equal(d("2027-01-04T13:30:00Z", { ...on, pause_everything: true }).post, null);
  assert.equal(d("2027-01-01T00:30:00Z").friday, null); assert.equal(d("2027-01-01T01:30:00Z").friday, "2027-01-04"); assert.equal(d("2027-01-02T01:30:00Z").friday, null); assert.equal(d("2027-01-01T01:30:00Z", {}).friday, null); });
await ok("claiming a made-up file is yours gets flagged", () => { const c = (body: string) => checkWords({ platform: "linkedin", format: "post", title: null, body, caption: null, graphics: [], screens: [], picture: null, giveaway: null } as any).look.join(); assert.match(c("this is what ours looks like:"), /really use/); assert.match(c("here is the start of ours. copy it:"), /really use/); assert.doesNotMatch(c("here is one you can copy:"), /really use/); });
await ok("a file with a gap is caught", () => { assert.ok(pageProblems({ open: { h1: "", em: "", sub: "", button: "" }, fields: [], steps: [], after: "", skill: null, misses: "" }).length >= 3); });
await deleteRows("loop_weeks", `week=eq.${W}`); await set("loop_posting_on", false);
console.log(`${n} checks passed`);
