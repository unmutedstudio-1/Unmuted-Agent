"use server";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { setFounderStatus } from "@/lib/status";
import { db } from "@/lib/supabase";

// The Recheck today block (8.8). Abhinav sends the check-back himself; these only record what he did.

const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** He sent the check-back: the founder is back in a conversation, waiting on their answer. */
export async function recheckSent(founderId: string): Promise<{ ok: boolean; error?: string }> {
  const who = await requireOwner();
  const { data, error } = await db().from("founders")
    .update({ status: "replied", status_reason: `checked back on ${istToday()} (${who})`, recheck_date: null, recheck_draft: null })
    .eq("id", founderId).eq("status", "not_now").select("id");
  revalidatePath("/today");
  if (error) return { ok: false, error: error.message };
  return data?.length ? { ok: true } : { ok: false, error: "Already changed." };
}

/** Still not now: a new recheck date (8 weeks, or 6 weeks before W27 Demo Day if that's later). */
export async function recheckAgain(founderId: string): Promise<{ ok: boolean; recheck?: string | null }> {
  const who = await requireOwner();
  const r = await setFounderStatus(founderId, "not_now", `Recheck today, ${who}`);
  await db().from("founders").update({ recheck_draft: null }).eq("id", founderId);
  revalidatePath("/today");
  return { ok: true, recheck: r.recheck };
}

export async function recheckLost(founderId: string): Promise<{ ok: boolean }> {
  const who = await requireOwner();
  await setFounderStatus(founderId, "lost", `Recheck today, ${who}`);
  await db().from("founders").update({ recheck_draft: null, recheck_date: null }).eq("id", founderId);
  revalidatePath("/today");
  return { ok: true };
}
