// One-time sign-in for posting (section 13), run on Abhinav's computer after he approves connecting.
//   npm run connect:linkedin    LinkedIn: post as Abhinav (scopes: openid profile w_member_social)
//   npm run connect:x           X: post as @abhinavops (scopes: tweet.read tweet.write users.read media.write offline.access)
// Uses the old app's developer apps (keys copied into .env) and their registered callback addresses on
// 127.0.0.1:8000, so the old app must be closed first. Tokens go to Supabase (oauth_tokens), never printed.
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { deleteRows, env, insertRows } from "../src/lib/supabase";

const provider = process.argv.includes("--x") ? "x" : "linkedin";
const PORT = 8000;
const REDIRECT = `http://127.0.0.1:${PORT}/${provider === "x" ? "x" : "linkedin"}/callback`;
const state = randomBytes(16).toString("hex");
const verifier = randomBytes(48).toString("base64url");

const url = provider === "x"
  ? `https://x.com/i/oauth2/authorize?${new URLSearchParams({ response_type: "code", client_id: env("X_CLIENT_ID"), redirect_uri: REDIRECT,
      scope: "tweet.read tweet.write users.read media.write offline.access", state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" })}`
  : `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: "code", client_id: env("LINKEDIN_CLIENT_ID"), redirect_uri: REDIRECT,
      state, scope: "openid profile w_member_social" })}`;

async function finish(code: string): Promise<string> {
  if (provider === "x") {
    const basic = Buffer.from(`${env("X_CLIENT_ID")}:${env("X_CLIENT_SECRET")}`).toString("base64");
    const r = await fetch("https://api.x.com/2/oauth2/token", { method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: env("X_CLIENT_ID") }) });
    const j = (await r.json()) as any;
    if (!j.access_token) throw new Error(`X didn't accept the sign-in: ${j.error_description ?? j.error ?? r.status}`);
    const me = (await (await fetch("https://api.x.com/2/users/me", { headers: { Authorization: `Bearer ${j.access_token}` } })).json()) as any;
    await deleteRows("oauth_tokens", "provider=eq.x");
    await insertRows("oauth_tokens", { provider: "x", access_token: j.access_token, refresh_token: j.refresh_token ?? null,
      expires_at: new Date(Date.now() + Number(j.expires_in ?? 7200) * 1000).toISOString(), scope: j.scope ?? null,
      account_id: me?.data?.id ?? null, account_name: me?.data?.username ? `@${me.data.username}` : null });
    return me?.data?.username ? `@${me.data.username}` : "your X account";
  }
  const r = await fetch("https://www.linkedin.com/oauth/v2/accessToken", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: env("LINKEDIN_CLIENT_ID"), client_secret: env("LINKEDIN_CLIENT_SECRET") }) });
  const j = (await r.json()) as any;
  if (!j.access_token) throw new Error(`LinkedIn didn't accept the sign-in: ${j.error_description ?? j.error ?? r.status}`);
  const me = (await (await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${j.access_token}` } })).json()) as any;
  if (!me?.sub) throw new Error("Signed in, but LinkedIn wouldn't say who you are.");
  await deleteRows("oauth_tokens", "provider=eq.linkedin");
  await insertRows("oauth_tokens", { provider: "linkedin", access_token: j.access_token, refresh_token: j.refresh_token ?? null,
    expires_at: new Date(Date.now() + Number(j.expires_in ?? 5184000) * 1000).toISOString(), scope: j.scope ?? null,
    account_id: `urn:li:person:${me.sub}`, account_name: me.name ?? null });
  return me.name ?? "your LinkedIn profile";
}

console.log(`\nOpen this link, sign in to ${provider === "x" ? "X as @abhinavops" : "LinkedIn"} and allow access:\n\n${url}\n`);
const server = http.createServer(async (req, res) => {
  const q = new URL(req.url ?? "/", REDIRECT).searchParams;
  if (q.get("state") !== state || !q.get("code")) { res.end("Waiting for the sign-in..."); return; }
  try {
    const who = await finish(q.get("code")!);
    res.end(`Done: connected ${who}. You can close this tab.`);
    console.log(`Connected ${who}. Saved to Supabase (the token isn't shown). Nothing was posted.`);
  } catch (e) {
    res.end("Sign-in failed. Close this tab and try again.");
    console.error((e as Error).message);
  }
  server.close();
});
server.on("error", (e: any) => { console.error(e.code === "EADDRINUSE" ? "Port 8000 is busy: close the old app first, then run this again." : e.message); process.exit(1); });
server.listen(PORT, "127.0.0.1");
