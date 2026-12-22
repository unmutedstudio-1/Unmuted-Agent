// A throwaway Supabase on this computer, for building and testing without the live database.
//   node scripts/dev/local-supabase.mjs        (http://127.0.0.1:54330, everything is gone when it stops)
// It runs the real migrations in a real Postgres (PGlite) and speaks the small part of the Supabase API
// the app uses. It listens on this computer only. Login: open /auth/confirm?token_hash=local on the site.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const PORT = Number(process.env.LOCAL_SUPABASE_PORT ?? 54330);
const EMAIL = "preview@example.test";
// LOCAL_SUPABASE_DATA keeps the data in a folder, so it survives a restart. Without it, everything is gone.
const dir = process.env.LOCAL_SUPABASE_DATA;
const pg = new PGlite({ ...(dir ? { dataDir: dir } : {}), extensions: { pgcrypto } });
const made = (await pg.query("select 1 from pg_tables where schemaname='public' and tablename='loop_items'")).rows.length;
if (!made) await pg.exec(`create role service_role; create role anon; create role authenticated;
  create schema extensions; create extension pgcrypto schema extensions;
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]); set search_path = public, extensions;`);
if (made) await pg.exec("set search_path = public, extensions");
else for (const f of readdirSync("supabase/migrations").sort()) {
  try { await pg.exec(readFileSync(`supabase/migrations/${f}`, "utf8")); await pg.exec("set search_path = public, extensions"); }
  catch (e) { console.error(`migration ${f}: ${e.message}`); process.exit(1); }
}

const id = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad name ${s}`); return `"${s}"`; };
const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
function where(params, args) {
  const out = [];
  const one = (col, expr) => {
    let not = "";
    if (expr.startsWith("not.")) { not = "not "; expr = expr.slice(4); }
    const k = expr.indexOf("."), op = expr.slice(0, k), v = expr.slice(k + 1);
    if (op === "is") return `${not}(${id(col)} is ${v === "null" ? "null" : v === "true" ? "true" : "false"})`;
    if (op === "in") { args.push(v.slice(1, -1).split(",").map((x) => x.replace(/^"|"$/g, ""))); return `${not}(${id(col)}::text = any($${args.length}::text[]))`; }
    if (!OPS[op]) throw new Error(`filter ${op} isn't supported here`);
    args.push(v); return `${not}(${id(col)} ${OPS[op]} $${args.length})`;
  };
  for (const [k, v] of params) if (!["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) out.push(one(k, v));
  return out.length ? ` where ${out.join(" and ")}` : "";
}
const cols = (p) => { const s = p.get("select"); return !s || s === "*" ? "*" : s.split(",").map(id).join(","); };
const types = {};
async function typeOf(table) {
  types[table] ??= Object.fromEntries((await pg.query("select column_name c, data_type t from information_schema.columns where table_schema='public' and table_name=$1", [table])).rows.map((r) => [r.c, r.t]));
  return types[table];
}
const bind = (t, c, v, args) => { args.push(t[c] === "jsonb" ? JSON.stringify(v) : v); return `$${args.length}${t[c] === "jsonb" ? "::jsonb" : ""}`; };

async function rest(method, table, p, body, h) {
  const args = [], T = `public.${id(table)}`, t = await typeOf(table);
  if (method === "GET" || method === "HEAD") {
    const w = where(p, args);
    const order = p.get("order") ? " order by " + p.get("order").split(",").map((o) => { const [c, ...r] = o.split("."); return `${id(c)} ${r.includes("desc") ? "desc" : "asc"}${r.includes("nullslast") ? " nulls last" : ""}`; }).join(",") : "";
    const total = (await pg.query(`select count(*)::int n from ${T}${w}`, args)).rows[0].n;
    if (method === "HEAD") return { rows: [], total };
    const limit = p.get("limit") ? ` limit ${Number(p.get("limit"))}` : "";
    return { rows: (await pg.query(`select ${cols(p)} from ${T}${w}${order}${limit}`, args)).rows, total };
  }
  if (method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    const keys = [...new Set(rows.flatMap(Object.keys))];
    const vals = rows.map((r) => `(${keys.map((k) => (r[k] === undefined ? "default" : bind(t, k, r[k], args))).join(",")})`).join(",");
    let c = "";
    if (/merge-duplicates/.test(h.prefer ?? "")) c = ` on conflict (${p.get("on_conflict").split(",").map(id).join(",")}) do update set ${keys.map((k) => `${id(k)}=excluded.${id(k)}`).join(",")}`;
    if (/ignore-duplicates/.test(h.prefer ?? "")) c = " on conflict do nothing";
    return { rows: (await pg.query(`insert into ${T} (${keys.map(id).join(",")}) values ${vals}${c} returning *`, args)).rows };
  }
  if (method === "PATCH") {
    const set = Object.keys(body).map((k) => `${id(k)}=${bind(t, k, body[k], args)}`).join(",");
    return { rows: (await pg.query(`update ${T} set ${set}${where(p, args)} returning *`, args)).rows };
  }
  if (method === "DELETE") return { rows: (await pg.query(`delete from ${T}${where(p, args)} returning *`, args)).rows };
  throw new Error(method);
}

const files = new Map();
if (dir && existsSync(`${dir}-files`)) for (const f of readdirSync(`${dir}-files`)) { const n = decodeURIComponent(f); files.set(n, { bytes: readFileSync(`${dir}-files/${f}`), type: n.endsWith(".png") ? "image/png" : "image/jpeg" }); }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const user = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: EMAIL, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
function session() {
  const exp = Math.floor(Date.now() / 1000) + 86400 * 7;
  return { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, email: EMAIL, role: "authenticated", exp })}.bG9jYWw`, token_type: "bearer", expires_in: 86400 * 7, expires_at: exp, refresh_token: "local", user };
}

createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const parts = []; for await (const c of req) parts.push(c);
  const bytes = Buffer.concat(parts), raw = bytes.toString("utf8");
  const send = (code, o, extra = {}) => { res.writeHead(code, { "content-type": "application/json", ...extra }); res.end(req.method === "HEAD" ? "" : JSON.stringify(o)); };
  try {
    if (u.pathname === "/auth/v1/user") return send(req.headers.authorization?.includes(".") ? 200 : 401, user);
    if (u.pathname === "/auth/v1/verify" || u.pathname === "/auth/v1/token") return send(200, session());
    if (u.pathname.startsWith("/auth/v1/")) return send(200, {});
    // Pictures, kept in memory
    const pub = u.pathname.match(/^\/storage\/v1\/object\/public\/(.+)$/);
    if (pub) { const f = files.get(pub[1]); if (!f) return send(404, {}); res.writeHead(200, { "content-type": f.type }); return res.end(f.bytes); }
    const put = u.pathname.match(/^\/storage\/v1\/object\/(.+)$/);
    if (put) { if (dir) { mkdirSync(`${dir}-files`, { recursive: true }); writeFileSync(`${dir}-files/${encodeURIComponent(put[1])}`, bytes); }
      files.set(put[1], { bytes, type: req.headers["content-type"] }); return send(200, { Key: put[1], Id: "1" }); }
    // Cloud jobs: the same task code, run on this computer
    const job = u.pathname.match(/^\/api\/v1\/tasks\/(loop-write|loop-rewrite|loop-giveaway)\/trigger$/);
    if (job) {
      const c = spawn(process.execPath, ["--import", "tsx", "scripts/dev/run-loop-job.ts", job[1], JSON.stringify(JSON.parse(raw).payload)], { stdio: "inherit", env: process.env });
      c.on("exit", (code) => console.log(`${job[1]} finished (${code})`));
      return send(200, { id: "run_local" });
    }
    const fn = u.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (fn) {
      const a = JSON.parse(raw || "{}"), k = Object.keys(a);
      const r = await pg.query(`select public.${id(fn[1])}(${k.map((x, i) => `${id(x)} => $${i + 1}`).join(",")}) r`, k.map((x) => a[x]));
      return send(200, r.rows[0].r);
    }
    const m = u.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
    if (!m) return send(404, { message: "not here" });
    const r = await rest(req.method, m[1], u.searchParams, raw ? JSON.parse(raw) : null, req.headers);
    // Plain dates go out the way Supabase sends them.
    const t = await typeOf(m[1]);
    const rows = r.rows.map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v instanceof Date ? (t[k] === "date" ? v.toISOString().slice(0, 10) : v.toISOString()) : v])));
    const range = { "content-range": `0-${Math.max(0, rows.length - 1)}/${r.total ?? "*"}` };
    if (/vnd\.pgrst\.object/.test(req.headers.accept ?? "")) return rows.length === 1 ? send(200, rows[0]) : send(406, { message: "not one row", code: "PGRST116" });
    send(req.method === "POST" ? 201 : 200, rows, range);
  } catch (e) { send(400, { message: e.message, code: e.code ?? "local" }); }
}).listen(PORT, "127.0.0.1", () => console.log(`local Supabase on http://127.0.0.1:${PORT}`));
