import "server-only";

/** Starts one of the loop's cloud jobs. TRIGGER_API_URL is only for the test setup on this computer. */
export async function startJob(job: "loop-write" | "loop-rewrite" | "loop-giveaway", payload: Record<string, unknown>) {
  const key = process.env.TRIGGER_SECRET_KEY;
  if (!key) throw new Error("The dashboard can't start jobs yet: TRIGGER_SECRET_KEY is missing.");
  const test = process.env.TRIGGER_API_URL;
  const base = test && /^http:\/\/127\.0\.0\.1:\d+$/.test(test) ? test : "https://api.trigger.dev";
  const r = await fetch(`${base}/api/v1/tasks/${job}/trigger`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ payload }), cache: "no-store" }).catch(() => null);
  if (!r?.ok) throw new Error(`The job didn't start (${r?.status ?? "no answer"}). Try again.`);
}
