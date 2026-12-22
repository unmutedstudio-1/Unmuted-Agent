"use server";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { redirect } from "next/navigation";
import { safe } from "@/lib/safe";

// 7.9: every change is written with who made it; the settings trigger logs old and new values.
const SPEC_CAPS: Record<string, number> = { cap_linkedin_requests: 20, cap_x_follows: 20, cap_x_dms: 10 };
const SWITCHES = ["email_paused", "content_paused", "send_desk_paused", "linkedin_notes_enabled", "pause_everything", "warmup_paused",
  "batch_picker_enabled", "batch_research_enabled", "content_posting", "plan_pages_live", "pilot_emails_on", "loop_friday_on", "loop_posting_on"];
const TEXTS = ["stripe_payment_link", "booking_link", "stay_payment_link"];

async function put(key: string, value: unknown, by: string) {
  const { error } = await db().from("settings").update({ value, updated_by: by }).eq("key", key);
  if (error) throw new Error(error.message);
}

async function setSwitchImpl(key: string, on: boolean) {
  const by = await requireOwner();
  if (!SWITCHES.includes(key)) throw new Error("Unknown switch.");
  if (key === "email_paused" && on === false) {
    const { data } = await db().from("settings").select("value").eq("key", "email1_opener").single();
    if (data?.value !== "media_team") throw new Error('Set the email 1 opener to "media_team" first.');
  }
  // The old daily posting and the weekly loop must never both be on: posts would double up.
  if (on && key === "loop_posting_on") {
    const { data } = await db().from("settings").select("key,value").in("key", ["content_posting", "content_paused"]);
    const s = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
    if (s.content_posting === true && s.content_paused === false) throw new Error("Turn off Old daily posting first, or posts could double up.");
  }
  if (!on && key === "content_paused") {
    const { data } = await db().from("settings").select("key,value").in("key", ["content_posting", "loop_posting_on"]);
    if (data?.length === 2 && data.every((r) => r.value === true)) throw new Error("Turn off Old daily posting first, or posts could double up.");
  }
  if (on && key === "content_posting") {
    const { data } = await db().from("settings").select("value").eq("key", "loop_posting_on").maybeSingle();
    if (data?.value === true) throw new Error("Turn off Weekly posting first, or posts could double up.");
  }
  await put(key, on, by);
  revalidatePath("/settings");
  revalidatePath("/desk");
  return {};
}

export async function setSwitch(key: string, on: boolean) { return safe(() => setSwitchImpl(key, on)); }

async function saveFormImpl(form: FormData) {
  const by = await requireOwner();
  const { data: rows } = await db().from("settings").select("key,value");
  const now = Object.fromEntries((rows ?? []).map((r) => [r.key, r.value]));

  for (const [key, max] of Object.entries(SPEC_CAPS)) {
    const n = Math.floor(Number(form.get(key)));
    if (!Number.isFinite(n) || n < 0) throw new Error("Caps must be whole numbers.");
    const v = Math.min(n, max);   // never above the spec cap
    if (v !== now[key]) await put(key, v, by);
  }
  const price = Math.round(Number(form.get("pilot_price_usd")));
  if (!Number.isFinite(price) || price <= 0) throw new Error("The pilot price must be a number.");
  if (price !== now.pilot_price_usd) await put("pilot_price_usd", price, by);

  for (const key of TEXTS) {
    const raw = String(form.get(key) ?? "").trim();
    if (raw && !/^https:\/\//.test(raw)) throw new Error("Links must start with https://");
    const v = raw || null;
    if (v !== now[key]) await put(key, v, by);
  }
  const opener = String(form.get("email1_opener") ?? "") === "media_team" ? "media_team" : null;
  if (opener !== now.email1_opener) {
    await put("email1_opener", opener, by);
    if (!opener && now.email_paused === false) await put("email_paused", true, by);   // no opener, no email
  }
  revalidatePath("/settings");
  revalidatePath("/desk");
}

/** The form posts here; the result comes back in the URL so it shows in production too. */
export async function saveForm(form: FormData) {
  const r = await safe(async () => { await saveFormImpl(form); return {}; });
  redirect(r.ok ? "/settings?saved=1" : `/settings?error=${encodeURIComponent(r.error)}`);
}
