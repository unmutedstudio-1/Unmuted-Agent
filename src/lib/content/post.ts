// Posting to X and LinkedIn through their official APIs (section 13), with the same app keys the old app
// used. The sign-ins live in the oauth_tokens table: X refresh tokens rotate on every use, so the newest
// one is saved before anything else. Nothing here runs unless the poster task decides a post is due.

import { env, selectRows, updateRows } from "../supabase";

const X_API = "https://api.x.com";
const LI_API = "https://api.linkedin.com";

export class PostError extends Error {}

async function token(provider: "x" | "linkedin") {
  const t = ((await selectRows("oauth_tokens", `select=*&provider=eq.${provider}`)) as any[])[0];
  if (!t?.access_token) throw new PostError(`${provider === "x" ? "X" : "LinkedIn"} isn't connected yet.`);
  return t;
}

/** A valid X access token, refreshed (and the new refresh token saved) when it's about to expire. */
export async function xAccessToken(): Promise<string> {
  const t = await token("x");
  if (t.expires_at && Date.parse(t.expires_at) > Date.now() + 120_000) return t.access_token;
  if (!t.refresh_token) throw new PostError("The X sign-in ran out and there's no refresh token. Run npm run connect:x again.");
  const basic = Buffer.from(`${env("X_CLIENT_ID")}:${env("X_CLIENT_SECRET")}`).toString("base64");
  const r = await fetch(`${X_API}/2/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${basic}` },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: env("X_CLIENT_ID") }),
  });
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok || !j.access_token) throw new PostError(`Couldn't renew the X sign-in (${r.status} ${j.error_description ?? j.error ?? ""}). Run npm run connect:x again.`);
  await updateRows("oauth_tokens", "provider=eq.x", {
    access_token: j.access_token, refresh_token: j.refresh_token ?? t.refresh_token,
    expires_at: new Date(Date.now() + Number(j.expires_in ?? 7200) * 1000).toISOString(), scope: j.scope ?? t.scope, updated_at: new Date().toISOString(),
  });
  return j.access_token;
}

export type Picture = { bytes: Uint8Array<ArrayBuffer>; type: string };

async function uploadToX(at: string, pic: Picture): Promise<string> {
  const form = new FormData();
  form.set("media", new Blob([pic.bytes], { type: pic.type }));
  form.set("media_category", "tweet_image");
  form.set("media_type", pic.type);
  const r = await fetch(`${X_API}/2/media/upload`, { method: "POST", headers: { Authorization: `Bearer ${at}` }, body: form });
  const j = (await r.json().catch(() => ({}))) as any;
  if (r.status === 403 || r.status === 401) throw new PostError("The X sign-in isn't allowed to send pictures yet. Connect X again.");
  if (!r.ok || !j?.data?.id) throw new PostError(`X refused the picture (${r.status}): ${String(j?.detail ?? j?.title ?? JSON.stringify(j?.errors ?? j)).slice(0, 200)}`);
  return String(j.data.id);
}

/** Posts text to X, with one picture if given. Returns the post id. */
export async function postToX(text: string, pic?: Picture): Promise<string> {
  const at = await xAccessToken();
  const media = pic ? { media: { media_ids: [await uploadToX(at, pic)] } } : {};
  const r = await fetch(`${X_API}/2/tweets`, { method: "POST", headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" }, body: JSON.stringify({ text, ...media }) });
  const j = (await r.json().catch(() => ({}))) as any;
  if (!r.ok || !j?.data?.id) throw new PostError(`X refused the post (${r.status}): ${String(j?.detail ?? j?.title ?? JSON.stringify(j?.errors ?? j)).slice(0, 200)}`);
  return String(j.data.id);
}

// LinkedIn reads post text as its own markup and cuts it off at these characters; a backslash makes them plain.
const LI_RESERVED = new Set("\\|{}@[]()<>#*_~".split(""));
export const liEscape = (text: string) => [...text].map((c) => (LI_RESERVED.has(c) ? `\\${c}` : c)).join("");

/** LinkedIn wants a YYYYMM version header and retires old ones after about a year: try the saved one, then recent months. */
function liVersions(): string[] {
  const saved = process.env.LINKEDIN_API_VERSION ?? "";
  const out: string[] = [];
  const d = new Date();
  for (let k = 0; k < 12; k++) { out.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`); d.setUTCMonth(d.getUTCMonth() - 1); }
  return [...(saved ? [saved] : []), ...out.filter((v) => v !== saved)];
}

/** Puts a picture on LinkedIn and returns its URN: ask for an upload address, then send the file there. */
async function uploadToLinkedIn(t: any, pic: Picture): Promise<string> {
  let last = "";
  for (const v of liVersions()) {
    const r = await fetch(`${LI_API}/rest/images?action=initializeUpload`, { method: "POST", body: JSON.stringify({ initializeUploadRequest: { owner: t.account_id } }),
      headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0", "LinkedIn-Version": v } });
    if (r.ok) {
      const { uploadUrl, image } = ((await r.json()) as any).value ?? {};
      if (!uploadUrl || !image) throw new PostError("LinkedIn gave no address for the picture.");
      const up = await fetch(uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": pic.type }, body: pic.bytes });
      if (!up.ok) throw new PostError(`LinkedIn refused the picture (${up.status}).`);
      return String(image);
    }
    last = `${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`;
    if (!(r.status === 426 || /version/i.test(last))) break;
  }
  throw new PostError(`LinkedIn refused the picture: ${last}`);
}

/** Posts text to LinkedIn as Abhinav, with one picture if given. Returns the post URN. */
export async function postToLinkedIn(text: string, pic?: Picture): Promise<string> {
  const t = await token("linkedin");
  if (t.expires_at && Date.parse(t.expires_at) < Date.now()) throw new PostError("The LinkedIn sign-in ran out. Run npm run connect:linkedin again.");
  const image = pic ? await uploadToLinkedIn(t, pic) : null;
  const body = JSON.stringify({
    ...(image ? { content: { media: { id: image } } } : {}),
    author: t.account_id, commentary: liEscape(text), visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
  });
  let last = "";
  for (const v of liVersions()) {
    const r = await fetch(`${LI_API}/rest/posts`, { method: "POST", body,
      headers: { Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0", "LinkedIn-Version": v } });
    if (r.ok) return r.headers.get("x-restli-id") ?? r.headers.get("x-linkedin-id") ?? "";
    last = `${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`;
    if (!(r.status === 426 || /version/i.test(last))) break;   // only a retired version header is worth another try
  }
  throw new PostError(`LinkedIn refused the post: ${last}`);
}

/** Days until the LinkedIn sign-in runs out (LinkedIn makes you sign in again about every 60 days). */
export async function linkedInDaysLeft(): Promise<number | null> {
  const t = ((await selectRows("oauth_tokens", "select=expires_at&provider=eq.linkedin")) as any[])[0];
  return t?.expires_at ? Math.floor((Date.parse(t.expires_at) - Date.now()) / 86400_000) : null;
}

export const postUrl = (platform: string, id: string) =>
  platform === "x" ? `https://x.com/i/web/status/${id}` : `https://www.linkedin.com/feed/update/${id}/`;
