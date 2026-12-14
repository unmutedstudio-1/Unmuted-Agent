// Minimal Supabase REST client using built-in fetch.
// Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment (.env locally,
// Trigger.dev environment variables in the cloud). Never hard-code keys.

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export async function insertRows<T extends Record<string, unknown>>(
  table: string,
  rows: T | T[],
): Promise<Record<string, unknown>[]> {
  const res = await fetch(`${env("SUPABASE_URL")}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
      Authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    throw new Error(`Supabase insert into ${table} failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as Record<string, unknown>[];
}
