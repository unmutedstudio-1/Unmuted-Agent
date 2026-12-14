// Google sign-in for the agent. Two kinds, never mixed:
//
// 1. Sending mailboxes (Google Workspace): one service account with domain-wide delegation.
//    GOOGLE_SERVICE_ACCOUNT_JSON holds its key (Trigger.dev environment only, never in code or the database).
//    Scopes: gmail.send (send our emails) and gmail.readonly (read replies and bounces in that mailbox).
// 2. Abhinav's own Gmail: read-only, and the code only ever searches the "Unmuted/Notifications" label.
//    GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GMAIL_NOTIFY_ADDRESS, GMAIL_NOTIFY_REFRESH_TOKEN.
// The optional seed inbox (10.5 daily seed test) works like 2: SEED_ADDRESS, SEED_REFRESH_TOKEN.

import { createSign } from "node:crypto";
import { env } from "./supabase";

export const SEND_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
];
export const POSTMASTER_SCOPE = "https://www.googleapis.com/auth/postmaster.readonly";

export const hasServiceAccount = () => !!process.env.GOOGLE_SERVICE_ACCOUNT_JSON;

const cache = new Map<string, { token: string; exp: number }>();

/** An access token that acts as `address` (a Workspace mailbox), through the service account. */
export async function workspaceToken(address: string, scopes: string[] = SEND_SCOPES): Promise<string> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("Sending mailboxes aren't connected yet (GOOGLE_SERVICE_ACCOUNT_JSON is not set).");
  // Stored as base64 of the key file (safe in .env and Trigger.dev), or as the JSON itself.
  const sa = JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8")) as { client_email: string; private_key: string };
  const key = `${address}|${scopes.join(" ")}`;
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;

  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: sa.client_email, sub: address, scope: scopes.join(" "),
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }),
  });
  const j = (await res.json()) as any;
  if (!res.ok || !j.access_token) throw new Error(`Google sign-in as ${address} failed: ${j.error_description ?? j.error ?? res.status}`);
  cache.set(key, { token: j.access_token, exp: Date.now() + Number(j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

/** An access token from a stored read-only refresh token (Abhinav's Gmail, the seed inbox). */
export async function refreshedToken(refreshToken: string, label: string): Promise<string> {
  const hit = cache.get(`rt|${refreshToken}`);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"),
      refresh_token: refreshToken, grant_type: "refresh_token",
    }),
  });
  const j = (await res.json()) as any;
  if (!res.ok || !j.access_token) throw new Error(`Gmail sign-in for ${label} failed: ${j.error_description ?? j.error ?? res.status}`);
  cache.set(`rt|${refreshToken}`, { token: j.access_token, exp: Date.now() + Number(j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

/** A Gmail API call as the signed-in mailbox ("me"). */
export async function gmailApi(token: string, path: string, init?: { method?: string; body?: unknown }): Promise<any> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    method: init?.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) throw new Error(`Gmail ${path.split("?")[0]} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
