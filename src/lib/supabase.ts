// Minimal Supabase REST client using built-in fetch.
// Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment (.env locally,
// Trigger.dev environment variables in the cloud). Never hard-code keys.

export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
    Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function call(method: string, path: string, body?: unknown, extra?: Record<string, string>) {
  const res = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, {
    method,
    headers: headers(extra),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase ${method} ${path.split("?")[0]} failed: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** GET rows with a PostgREST query string, e.g. "select=*&reason=eq.old_agent". */
export async function selectRows(table: string, query: string): Promise<Record<string, unknown>[]> {
  return (await call("GET", `${table}?${query}`)) as Record<string, unknown>[];
}

export async function insertRows<T extends Record<string, unknown>>(
  table: string,
  rows: T | T[],
): Promise<Record<string, unknown>[]> {
  return (await call("POST", table, rows, { Prefer: "return=representation" })) as Record<string, unknown>[];
}

/** Call a database function (POST /rpc/name). */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  return (await call("POST", `rpc/${fn}`, args)) as T;
}

/** DELETE rows matching a PostgREST filter. */
export async function deleteRows(table: string, filter: string) {
  return (await call("DELETE", `${table}?${filter}`, undefined, { Prefer: "return=representation" })) as Record<string, unknown>[];
}

/** PATCH rows matching a PostgREST filter, e.g. "id=eq.<uuid>". */
export async function updateRows(table: string, filter: string, patch: Record<string, unknown>) {
  return (await call("PATCH", `${table}?${filter}`, patch, { Prefer: "return=representation" })) as Record<string, unknown>[];
}

// ---------- research cache (cost rule: never fetch the same page or search twice) ----------

export async function cacheGet<T = unknown>(key: string): Promise<T | null> {
  const rows = await selectRows("research_cache", `select=value&key=eq.${encodeURIComponent(key)}`);
  return rows.length ? (rows[0].value as T) : null;
}

export async function cachePut(key: string, kind: string, value: unknown): Promise<void> {
  await call("POST", "research_cache?on_conflict=key", { key, kind, value }, { Prefer: "resolution=merge-duplicates,return=minimal" });
}

/** All settings as {key: value}. */
export async function getSettings(): Promise<Record<string, unknown>> {
  const rows = await selectRows("settings", "select=key,value");
  return Object.fromEntries(rows.map((r) => [r.key as string, r.value]));
}

/** PostgREST "in" list value, quoted. */
export function inList(values: string[]): string {
  return `(${values.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(",")})`;
}

/**
 * Copies a founder photo into the public founder-photos bucket and returns its
 * permanent URL. YC avatar links are signed and expire after an hour. Returns the
 * stored URL unchanged if it is already ours, and null if the download fails.
 */
export async function storePhoto(founderId: string, source: string | null | undefined): Promise<string | null> {
  if (!source) return null;
  const base = env("SUPABASE_URL");
  if (source.startsWith(`${base}/storage/`)) return source;
  try {
    const res = await fetch(source, { headers: { "User-Agent": "Mozilla/5.0 (UnmutedAgent)" } });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0];
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
    const path = `${founderId}.${ext}`;
    const up = await fetch(`${base}/storage/v1/object/founder-photos/${path}`, {
      method: "POST",
      headers: { apikey: env("SUPABASE_SERVICE_ROLE_KEY"), Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": type, "x-upsert": "true", "Cache-Control": "max-age=86400" },
      body: Buffer.from(await res.arrayBuffer()),
    });
    if (!up.ok) return null;
    return `${base}/storage/v1/object/public/founder-photos/${path}?v=${Date.now().toString(36)}`;
  } catch {
    return null;
  }
}

/** Inserts rows, skipping any that would break the unique key named in onConflict. */
export async function insertIgnore(table: string, rows: Record<string, unknown>[], onConflict: string): Promise<Record<string, unknown>[]> {
  if (!rows.length) return [];
  return (await call("POST", `${table}?on_conflict=${onConflict}`, rows, { Prefer: "resolution=ignore-duplicates,return=representation" })) as Record<string, unknown>[];
}
