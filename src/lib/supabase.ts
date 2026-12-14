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
