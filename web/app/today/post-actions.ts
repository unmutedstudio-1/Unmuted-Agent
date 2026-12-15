"use server";
import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";

// The veto window (13.2a): Kill takes a post out of its slot, and the slot stays empty. Undo puts it back
// while its time hasn't come. Nothing here posts anything.

export async function killPost(id: string): Promise<{ ok: boolean; error?: string }> {
  const who = await requireOwner();
  const { data, error } = await db().from("content_posts")
    .update({ status: "killed", killed_at: new Date().toISOString(), killed_by: who })
    .eq("id", id).eq("status", "scheduled").gt("slot_at", new Date().toISOString()).select("id");
  revalidatePath("/today");
  if (error) return { ok: false, error: error.message };
  return data?.length ? { ok: true } : { ok: false, error: "Too late: it already went out or its time has passed." };
}

export async function restorePost(id: string): Promise<{ ok: boolean; error?: string }> {
  await requireOwner();
  const { data, error } = await db().from("content_posts")
    .update({ status: "scheduled", killed_at: null, killed_by: null })
    .eq("id", id).eq("status", "killed").gt("slot_at", new Date().toISOString()).select("id");
  revalidatePath("/today");
  if (error) return { ok: false, error: error.message };
  return data?.length ? { ok: true } : { ok: false, error: "Its time has passed, so it stays killed." };
}
