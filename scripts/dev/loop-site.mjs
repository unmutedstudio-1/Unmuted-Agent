// Runs the website copy (../Unmuted-website-loop) on port 3320 with the free file pages reading the
// throwaway database. Start scripts/dev/loop-preview.mjs first.
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const DB = "http://127.0.0.1:54330", site = resolve(dirname(fileURLToPath(import.meta.url)), "../../../Unmuted-website-loop");
const token = (await (await fetch(`${DB}/rest/v1/app_secrets?select=value&name=eq.pilot_writer_token`)).json())[0].value;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/SUPABASE|TRIGGER|PILOT|STRIPE|TELEGRAM/.test(k)));
const kid = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "-H", "localhost", "-p", "3320"], { cwd: site, stdio: "inherit", env: { ...env, LOOP_TEST_DB: DB, LOOP_TEST_TOKEN: token } });
kid.on("exit", () => process.exit()); for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { kid.kill(); process.exit(); });
