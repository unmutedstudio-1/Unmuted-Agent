// One-time read-only Gmail sign-in, run on Abhinav's computer after he approves connecting.
//   npm run google-signin             his own Gmail (only the "Unmuted/Notifications" label is ever searched)
//   npm run google-signin -- --seed   the seed inbox for the daily seed test (10.5)
// Asks Google for gmail.readonly only. Saves the refresh token to .env without printing it.
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { NOTIFY_QUERY } from "../src/lib/gmail";
import { gmailApi } from "../src/lib/google";
import { env } from "../src/lib/supabase";

const seed = process.argv.includes("--seed");
const ADDR = seed ? "SEED_ADDRESS" : "GMAIL_NOTIFY_ADDRESS";
const TOKEN = seed ? "SEED_REFRESH_TOKEN" : "GMAIL_NOTIFY_REFRESH_TOKEN";
const PORT = 53682, REDIRECT = `http://127.0.0.1:${PORT}/`;
const verifier = randomBytes(32).toString("base64url");
const state = randomBytes(12).toString("hex");

function saveEnv(values: Record<string, string>) {
  let text = readFileSync(".env", "utf8");
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    text = new RegExp(`^${k}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${k}=.*$`, "m"), line) : `${text.trimEnd()}\n${line}\n`;
  }
  writeFileSync(".env", text);
}

const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: env("GOOGLE_CLIENT_ID"), redirect_uri: REDIRECT, response_type: "code", access_type: "offline", prompt: "consent",
  scope: "https://www.googleapis.com/auth/gmail.readonly", state,
  code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
})}`;
console.log(`\nOpen this link, sign in with ${seed ? "the seed Gmail" : "your own Gmail"} and allow read-only access:\n\n${url}\n`);

const server = http.createServer(async (req, res) => {
  const q = new URL(req.url ?? "/", REDIRECT).searchParams;
  if (q.get("state") !== state || !q.get("code")) { res.end("Waiting for Google..."); return; }
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: q.get("code")!, client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), redirect_uri: REDIRECT, grant_type: "authorization_code", code_verifier: verifier }) });
  const j = (await r.json()) as any;
  if (!j.refresh_token) { res.end("Sign-in failed. Close this tab and try again."); console.error("No refresh token:", j.error_description ?? j.error); process.exit(1); }
  const profile = await gmailApi(j.access_token, "profile");
  saveEnv({ [ADDR]: profile.emailAddress, [TOKEN]: j.refresh_token });
  res.end("Done. You can close this tab.");
  console.log(`Signed in as ${profile.emailAddress}. Saved to .env (the token isn't shown).`);
  if (!seed) {
    const list = await gmailApi(j.access_token, `messages?maxResults=50&q=${encodeURIComponent(NOTIFY_QUERY)}`);
    console.log(`The label search "${NOTIFY_QUERY}" finds ${list.resultSizeEstimate ?? 0} message(s) from the last 2 days.`);
  }
  server.close();
});
server.listen(PORT, "127.0.0.1");
