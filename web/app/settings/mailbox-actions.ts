"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";
import { safe } from "@/lib/safe";

// Sending mailboxes (spec 11.1), added and paused here. A new mailbox starts paused.
// No password or key is stored: the agent signs in to Google Workspace with its service account.
const MAX_CAP = 20;   // 20 a day was the December single-mailbox limit; the ramp tops out at 15
const FREE = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com"];

async function log(key: string, oldValue: unknown, newValue: unknown, by: string) {
  await db().from("settings_log").insert({ key, old_value: oldValue, new_value: newValue, changed_by: by });
}

const back = (r: { ok: boolean; error?: string }) => redirect(r.ok ? "/settings?saved=1#mailboxes" : `/settings?error=${encodeURIComponent(r.error ?? "")}#mailboxes`);

export async function addMailbox(form: FormData) {
  const r = await safe(async () => {
    const by = await requireOwner();
    const address = String(form.get("address") ?? "").trim().toLowerCase();
    const fromName = String(form.get("from_name") ?? "").trim() || "Abhinav";
    const cap = Math.min(MAX_CAP, Math.max(1, Math.floor(Number(form.get("daily_cap") ?? 15))));
    const warmed = form.get("warmed") === "on";
    if (!/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(address)) throw new Error("That doesn't look like an email address.");
    const domain = address.split("@")[1];
    if (/influensal/i.test(address) || /influensal/i.test(fromName)) throw new Error("influensal.com is never used for sending.");
    if (FREE.includes(domain)) throw new Error("Sending mailboxes have to be Google Workspace addresses on your own domain.");
    const coldStart = warmed ? new Date(Date.now() - 21 * 86400_000).toISOString().slice(0, 10) : null;
    const { error } = await db().from("mailboxes").insert({ address, domain, from_name: fromName, daily_cap: cap, cold_start: coldStart, paused: true });
    if (error) throw new Error(error.code === "23505" ? "That mailbox is already added." : error.message);
    await log(`mailbox:${address}`, null, { added: true, daily_cap: cap, warmed, paused: true }, by);
    revalidatePath("/settings");
    return {};
  });
  back(r);
}

export async function mailboxAction(form: FormData) {
  const r = await safe(async () => {
    const by = await requireOwner();
    const address = String(form.get("address") ?? "");
    const what = String(form.get("what") ?? "");
    const { data: box } = await db().from("mailboxes").select("*").eq("address", address).single();
    if (!box) throw new Error("Mailbox not found.");
    const set = async (patch: Record<string, unknown>) => {
      const { error } = await db().from("mailboxes").update(patch).eq("address", address);
      if (error) throw new Error(error.message);
      await log(`mailbox:${address}`, Object.fromEntries(Object.keys(patch).map((k) => [k, box[k]])), patch, by);
    };
    if (what === "pause") await set({ paused: true, paused_reason: "paused in Settings" });
    else if (what === "resume") await set({ paused: false, auto_paused: false, paused_reason: null });
    else if (what === "cap") {
      const cap = Math.min(MAX_CAP, Math.max(0, Math.floor(Number(form.get("daily_cap")))));
      if (!Number.isFinite(cap)) throw new Error("The cap must be a number.");
      await set({ daily_cap: cap });
    } else if (what === "remove") {
      const { count } = await db().from("touches").select("id", { count: "exact", head: true }).eq("from_mailbox", address);
      if (count) throw new Error("This mailbox has sent emails, so it can only be paused (its threads continue from it).");
      const { error } = await db().from("mailboxes").delete().eq("address", address);
      if (error) throw new Error(error.message);
      await log(`mailbox:${address}`, { added: true }, { removed: true }, by);
    } else throw new Error("Unknown action.");
    revalidatePath("/settings");
    return {};
  });
  back(r);
}
