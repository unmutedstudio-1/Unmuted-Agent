// Runs the dashboard on this computer against a test database kept in .local-db (port 3100).
//   node scripts/dev/loop-preview.mjs
// Only two real keys are used: OpenRouter (writing) and Firecrawl (opening the public test page). No live
// database, X, LinkedIn or Telegram key is passed on, so nothing here can post or change live data.
// Log in by opening http://localhost:3100/auth/confirm?token_hash=local
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const envFile = [`${root}/.env`, resolve(root, "../Unmuted-Agent/.env")].find(existsSync);
const keys = Object.fromEntries((envFile ? readFileSync(envFile, "utf8") : "").split(/\r?\n/).map((l) => l.match(/^(OPENROUTER_API_KEY|FIRECRAWL_API_KEY)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
const DB = "http://127.0.0.1:54330", PORT = process.env.PORT ?? "3100";
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/SUPABASE|TRIGGER|TELEGRAM|LINKEDIN|^X_|GOOGLE|GMAIL|SEED/.test(k)));
const jobs = { ...base, ...keys, LOCAL_SUPABASE_DATA: `${root}/.local-db`, SUPABASE_URL: DB, SUPABASE_SERVICE_ROLE_KEY: "local" };
const web = { ...base, PORT, NEXT_PUBLIC_SUPABASE_URL: DB, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "local", SUPABASE_SERVICE_ROLE_KEY: "local", OWNER_EMAIL: "preview@example.test", TRIGGER_SECRET_KEY: "local", TRIGGER_API_URL: DB };
const kids = [
  spawn(process.execPath, ["scripts/dev/local-supabase.mjs"], { cwd: root, env: jobs, stdio: "inherit" }),
  spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "localhost", "-p", PORT], { cwd: `${root}/web`, env: web, stdio: "inherit" }),
];
const stop = () => { kids.forEach((k) => k.kill()); process.exit(); };
kids.forEach((k) => k.on("exit", stop)); process.on("SIGINT", stop); process.on("SIGTERM", stop);
