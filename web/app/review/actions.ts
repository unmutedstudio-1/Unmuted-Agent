"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";

// Review: Abhinav approves, edits or drops a founder the self-check held. Approving puts them
// back in the queue; the daily builders then create their emails and Send Desk actions as usual.

const clean = (v: FormDataEntryValue | null) => String(v ?? "").replace(/\r\n/g, "\n").replace(/\s*—\s*/g, ", ").trim();
const back = (msg: string, ok = false) => redirect(`/review?${ok ? "saved" : "error"}=${encodeURIComponent(msg)}`);

export async function reviewSave(form: FormData) {
  const by = await requireOwner();
  const id = String(form.get("id") ?? "");
  const approve = form.get("mode") === "approve";
  const sb = db();
  const { data: f } = await sb.from("founders").select("first_name,company,status,status_reason,messages,assets,hook").eq("id", id).single();
  if (!f || f.status !== "held") back("That founder isn't held any more.");
  const m = structuredClone(f!.messages ?? null) as any;
  const a = structuredClone(f!.assets ?? {}) as any;
  if (approve && !m) back(`${f!.company}: nothing was written yet, so there's nothing to approve. Drop them, or ask Claude to write them.`);

  if (m) {
    const set = (path: [string, string], key: string) => { const v = clean(form.get(key)); if (v && m[path[0]]) m[path[0]][path[1]] = v; };
    set(["email_1", "subject"], "email_1_subject");
    set(["email_1", "body"], "email_1_body");
    set(["li_message", "text"], "li_message");
    set(["x_dm", "text"], "x_dm");
  }
  if (Array.isArray(a.posts)) a.posts = a.posts.map((p: any, k: number) => { const v = clean(form.get(`post_${k}`)); return v ? { ...p, text: v } : p; });
  const hook = clean(form.get("hook")) || f!.hook;

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { messages: m, assets: a, hook, reviewed_at: now, reviewed_by: by };
  if (approve) {
    patch.status = "queued";
    patch.status_reason = `approved in Review by ${by} (was held: ${String(f!.status_reason ?? "").slice(0, 300)})`;
  }
  const { error } = await sb.from("founders").update(patch).eq("id", id).eq("status", "held");
  if (error) back(error.message);
  revalidatePath("/review");
  back(approve ? `${f!.first_name ?? f!.company} approved. Their messages join the queue at the next daily build.` : "Edits saved.", true);
}

export async function reviewDrop(form: FormData) {
  const by = await requireOwner();
  const id = String(form.get("id") ?? "");
  const reason = clean(form.get("reason")) || "not a fit";
  const sb = db();
  const { data: f } = await sb.from("founders").select("first_name,company,status").eq("id", id).single();
  if (!f || f.status !== "held") back("That founder isn't held any more.");
  const now = new Date().toISOString();
  const { error } = await sb.from("founders").update({ status: "lost", status_reason: `dropped in Review by ${by}: ${reason}`, reviewed_at: now, reviewed_by: by })
    .eq("id", id).eq("status", "held");
  if (error) back(error.message);
  revalidatePath("/review");
  back(`${f!.first_name ?? f!.company} dropped.`, true);
}
