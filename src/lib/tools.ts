// Paid research tools. Exa finds people and posts and returns page text;
// Firecrawl is only the fallback when Exa's text for a page comes back thin.
// treg finds and verifies work email. X API does read-only user lookups.
// Search/fetch logic ported from the old app's agent/tools.py and agent/emails.py.

import { cacheGet, cachePut, env } from "./supabase";
import {
  EXA_USD_PER_PAGE_TEXT, EXA_USD_PER_SEARCH, FIRECRAWL_USD_PER_PAGE, X_USD_PER_READ, type Spend,
} from "./spend";

export class ToolError extends Error {}

export type Page = { url: string; title: string; text: string; published: string | null; author: string | null; via: string };

const MAX_PAGE_CHARS = 12_000;

function tidy(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\]\((https?:\/\/[^)\s]{150,})\)/g, "]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------- Exa ----------

async function exa(path: string, body: unknown): Promise<any> {
  const res = await fetch(`https://api.exa.ai${path}`, {
    method: "POST",
    headers: { "x-api-key": env("EXA_API_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 402) throw new ToolError("Out of Exa credit.");
  if (res.status === 401 || res.status === 403) throw new ToolError("Exa rejected the key.");
  if (!res.ok) throw new ToolError(`Exa ${path} failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const toPage = (x: any, via: string): Page => ({
  url: x.url,
  title: x.title ?? "",
  text: tidy(x.text ?? "").slice(0, MAX_PAGE_CHARS),
  published: (x.publishedDate ?? "").slice(0, 10) || null,
  author: x.author ?? null,
  via,
});

export async function exaSearch(
  spend: Spend,
  query: string,
  opts: { num?: number; includeDomains?: string[]; maxChars?: number; since?: string; category?: string } = {},
): Promise<Page[]> {
  const num = opts.num ?? 5;
  const key = `exa:search:${query}|${num}|${(opts.includeDomains ?? []).join(",")}|${opts.since ?? ""}|${opts.category ?? ""}|${opts.maxChars ?? 2000}`;
  const hit = await cacheGet<Page[]>(key);
  if (hit) { spend.used.cacheHits++; return hit; }
  if (!spend.allow("exaSearches")) return [];
  spend.check();
  const pages = await exaSearchUncached(spend, query, num, opts);
  await cachePut(key, "exa_search", pages);
  return pages;
}

async function exaSearchUncached(
  spend: Spend, query: string, num: number,
  opts: { includeDomains?: string[]; maxChars?: number; since?: string; category?: string },
): Promise<Page[]> {
  const data = await exa("/search", {
    query,
    numResults: num,
    type: "auto",
    contents: { text: { maxCharacters: opts.maxChars ?? 2000 } },
    ...(opts.includeDomains ? { includeDomains: opts.includeDomains } : {}),
    ...(opts.since ? { startPublishedDate: `${opts.since}T00:00:00.000Z` } : {}),
    ...(opts.category ? { category: opts.category } : {}),
  });
  const results = (data.results ?? []).filter((x: any) => x.url);
  const usd = data.costDollars?.total ?? EXA_USD_PER_SEARCH + results.length * EXA_USD_PER_PAGE_TEXT;
  await spend.add("exa", usd, `search: ${query}`);
  return results.map((x: any) => toPage(x, "exa"));
}

/** Page text for known URLs. Thin pages (under thinChars) are re-read with Firecrawl. */
export async function readPages(spend: Spend, urls: string[], thinChars: number): Promise<{ pages: Page[]; notes: string[] }> {
  const notes: string[] = [];
  const pages: Page[] = [];
  const misses: string[] = [];
  for (const url of [...new Set(urls.filter(Boolean).map(normUrl))]) {
    const hit = await cacheGet<Page>(`page:${url}`);
    if (hit) { spend.used.cacheHits++; pages.push(hit); }
    else if (spend.allow("exaPages")) misses.push(url);
  }
  if (!misses.length) return { pages, notes };

  spend.check();
  const data = await exa("/contents", { urls: misses.map((u) => `https://${u}`), text: { maxCharacters: MAX_PAGE_CHARS }, livecrawl: "fallback" });
  const got = new Map<string, Page>();
  for (const x of data.results ?? []) got.set(normUrl(x.url), toPage(x, "exa"));
  await spend.add("exa", data.costDollars?.total ?? got.size * EXA_USD_PER_PAGE_TEXT, `contents: ${misses.length} urls`);

  for (const url of misses) {
    const p = got.get(url);
    let best = p ?? null;
    if ((!p || p.text.length < thinChars) && spend.allow("firecrawlPages")) {
      try {
        const fc = await firecrawl(spend, `https://${url}`);
        if (fc.text.length > (p?.text.length ?? 0)) { best = fc; notes.push(`Exa text was thin for ${url}; used Firecrawl.`); }
      } catch (e) {
        notes.push(`Firecrawl couldn't read ${url}: ${(e as Error).message}`);
      }
    }
    if (best?.text) { pages.push(best); await cachePut(`page:${url}`, `page_${best.via}`, best); }
    else notes.push(`No readable text for ${url}.`);
  }
  return { pages, notes };
}

/** Cache key form of a URL: no scheme, no www, no trailing slash, no query or hash. */
export function normUrl(u: string): string {
  return u.trim().replace(/^https?:\/\/(www\.)?/i, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
}

async function firecrawl(spend: Spend, url: string): Promise<Page> {
  spend.check();
  const res = await fetch("https://api.firecrawl.dev/v1/scrape", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("FIRECRAWL_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true }),
  });
  if (res.status === 402) throw new ToolError("Out of Firecrawl credit.");
  if (!res.ok) throw new ToolError(`HTTP ${res.status}`);
  await spend.add("firecrawl", FIRECRAWL_USD_PER_PAGE, url);
  const data = ((await res.json()) as any).data ?? {};
  const meta = data.metadata ?? {};
  return { url: meta.sourceURL ?? url, title: meta.title ?? "", text: tidy(data.markdown ?? "").slice(0, MAX_PAGE_CHARS), published: null, author: null, via: "firecrawl" };
}

// ---------- YC (free, public) ----------

export type YcFounder = {
  name: string; title: string; bio: string; photo: string | null; x_url: string | null; linkedin_url: string | null;
};
export type YcCompany = {
  slug: string; name: string; batch: string; one_liner: string; long_description: string; website: string;
  url: string; founders: YcFounder[]; launch_urls: string[]; location: string; tags: string[];
};

function unescapeHtml(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export async function ycCompany(slug: string): Promise<YcCompany> {
  const url = `https://www.ycombinator.com/companies/${slug}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (UnmutedAgent research)" } });
  if (!res.ok) throw new ToolError(`YC page ${slug} returned HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/data-page="([^"]+)"/);
  if (!m) throw new ToolError(`YC page ${slug} has no company data.`);
  const c = JSON.parse(unescapeHtml(m[1])).props?.company ?? {};
  const launches = [...html.matchAll(/https:\/\/www\.ycombinator\.com\/launches\/[A-Za-z0-9-]+/g)].map((x) => x[0]);
  return {
    slug,
    name: c.name,
    batch: c.batch_name,
    one_liner: c.one_liner ?? "",
    long_description: c.long_description ?? "",
    website: c.website ?? "",
    url,
    founders: (c.founders ?? []).map((f: any) => ({
      name: (f.full_name ?? "").trim(),
      title: f.title ?? "",
      bio: f.founder_bio ?? "",
      photo: f.avatar_thumb_url ?? null,
      x_url: f.twitter_url || null,
      linkedin_url: f.linkedin_url || null,
    })),
    launch_urls: [...new Set(launches)],
    location: [c.city, c.location, c.country].filter(Boolean).join(", "),
    tags: c.tags ?? [],
  };
}

// ---------- treg: email find + verify ----------

export type EmailResult = { email: string | null; status: "valid" | "unverified" | "catch_all" | "risky" | "invalid" | "none"; source: string };

export async function findEmail(
  spend: Spend, q: { fullName: string; domain: string | null; linkedinUrl: string | null },
): Promise<EmailResult> {
  const body: Record<string, string> = {};
  if (q.domain) body.domain = q.domain;
  if (q.fullName) body.full_name = q.fullName;
  if (q.linkedinUrl?.includes("linkedin.com/in/")) body.linkedin_url = q.linkedinUrl.split("?")[0];
  if (!body.linkedin_url && !(body.domain && body.full_name)) return { email: null, status: "none", source: "not enough to search with" };
  const key = `treg:${body.full_name ?? ""}|${body.domain ?? ""}|${body.linkedin_url ?? ""}`.toLowerCase();
  const hit = await cacheGet<EmailResult>(key);
  if (hit) { spend.used.cacheHits++; return hit; }
  const result = await findEmailUncached(spend, q, body);
  await cachePut(key, "treg_email", result);
  return result;
}

async function findEmailUncached(
  spend: Spend, q: { domain: string | null }, body: Record<string, string>,
): Promise<EmailResult> {
  spend.check();
  const headers: Record<string, string> = {
    "X-Treg-Token": env("TREG_TOKEN"), "X-Treg-Route-Verify": "true", "X-Treg-Route-Max-Cost": "0.05", "Content-Type": "application/json",
  };
  if (q.domain) headers["X-Treg-Route-Domain-Match"] = "strict";
  const res = await fetch("https://treg.to/call/treg.people.email.find", { method: "POST", headers, body: JSON.stringify(body) });
  const usd = Number(res.headers.get("x-treg-cost-micro") ?? 0) / 1_000_000;
  if (usd) await spend.add("treg", usd, "email find");
  if (res.status === 402) throw new ToolError("Out of treg credit.");
  if (res.status === 451) return { email: null, status: "none", source: "person opted out of lookups" };
  if (!res.ok) throw new ToolError(`treg email find failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as any;
  const out = data.output ?? {};
  const meta = data._treg ?? {};
  const email = String(out.email ?? "").trim().toLowerCase() || null;
  const served = res.headers.get("x-treg-served-by") ?? meta.served_by ?? "treg";
  if (!email) return { email: null, status: "none", source: "no email found" };
  if (q.domain && meta.domain_match === false) return { email: null, status: "none", source: `only an address at another company` };
  const v = meta.verification?.output ?? meta.verification ?? {};
  const s = String(v.verdict ?? v.status ?? v.result ?? "").toLowerCase();
  // treg's verdict decides (Abhinav, Dec 14). No verdict at all = "unverified": still emailed, guarded by the bounce auto-pause.
  let status: EmailResult["status"] = "unverified";
  if (v.valid === true || ["valid", "deliverable", "ok"].includes(s) || (!s && out.verified === true)) status = "valid";
  else if (["invalid", "undeliverable", "bounce", "bounced"].includes(s)) status = "invalid";
  else if (["catch_all", "catch-all", "catchall", "accept_all", "accept-all", "acceptall"].includes(s) || v.catch_all === true || v.accept_all === true) status = "catch_all";
  else if (s === "risky") status = "risky";
  return { email, status, source: `treg (${served})` };
}

// ---------- X API (read only) ----------

export type XProfile = {
  id: string; handle: string; name: string; description: string; photo: string | null;
  posts: { url: string; text: string; date: string }[];
  last_active?: string | null; // any activity, replies included
};

async function xGet(spend: Spend, path: string): Promise<any> {
  spend.check();
  const res = await fetch(`https://api.x.com/2${path}`, { headers: { Authorization: `Bearer ${env("X_BEARER_TOKEN")}` } });
  await spend.add("x_api", X_USD_PER_READ, path.split("?")[0]);
  if (res.status === 404) return null;
  if (!res.ok) throw new ToolError(`X API ${path.split("?")[0]} failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export async function xProfile(spend: Spend, handle: string): Promise<XProfile | null> {
  // v2: their own posts only (no replies or retweets), Dec 14.
  const key = `x:user:v2:${handle.toLowerCase()}`;
  const hit = await cacheGet<{ profile: XProfile | null }>(key);
  if (hit) { spend.used.cacheHits++; return hit.profile; }
  const profile = await xProfileUncached(spend, handle);
  await cachePut(key, "x_user", { profile });
  return profile;
}

async function xProfileUncached(spend: Spend, handle: string): Promise<XProfile | null> {
  const u = await xGet(spend, `/users/by/username/${encodeURIComponent(handle)}?user.fields=description,profile_image_url,most_recent_tweet_id`);
  const user = u?.data;
  if (!user) return null;
  let posts: XProfile["posts"] = [];
  if (user.most_recent_tweet_id) {
    const t = await xGet(spend, `/users/${user.id}/tweets?max_results=10&exclude=retweets,replies&tweet.fields=created_at,note_tweet`);
    posts = (t?.data ?? []).map((p: any) => ({
      url: `https://x.com/${user.username}/status/${p.id}`,
      text: p.note_tweet?.text ?? p.text,
      date: String(p.created_at ?? "").slice(0, 10),
    }));
  }
  return {
    id: user.id, handle: user.username, name: user.name, description: user.description ?? "",
    photo: user.profile_image_url ?? null, posts,
    // Last activity of any kind (replies included), read free from the tweet id's timestamp.
    last_active: user.most_recent_tweet_id
      ? new Date(Number((BigInt(user.most_recent_tweet_id) >> 22n) + 1288834974657n)).toISOString().slice(0, 10)
      : null,
  };
}
