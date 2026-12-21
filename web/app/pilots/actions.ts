"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";

// Pilots: Abhinav finishes and approves the emails that carry real work, and records stay or stop.
// Approving sends nothing by itself: the hourly check sends it at 9 AM on its day, in the founder's time zone.

const clean = (v: FormDataEntryValue | null) => String(v ?? "").replace(/\r\n/g, "\n").replace(/\s*[—–]\s*/g, ", ").trim();
const back = (msg: string, ok = false): never => redirect(`/pilots?${ok ? "saved" : "error"}=${encodeURIComponent(msg)}`);

export async function pilotEmail(form: FormData) {
  const by = await requireOwner();
  const id = Number(form.get("id"));
  const mode = String(form.get("mode") ?? "save");
  const sb = db();
  const now = new Date().toISOString();
  if (mode === "skip" || mode === "undo") {
    const { data } = await sb.from("pilot_emails").update({ status: mode === "skip" ? "skipped" : "draft", approved_at: null, updated_at: now })
      .eq("id", id).in("status", mode === "skip" ? ["draft", "approved"] : ["approved", "skipped"]).select("id");
    if (!data?.length) back("That email was already sent.");
    revalidatePath("/pilots");
    back(mode === "skip" ? "Skipped. It won't be sent." : "Back to draft.", true);
  }
  const subject = clean(form.get("subject")), body = clean(form.get("body"));
  if (!subject || !body) back("The subject and the email can't be empty.");
  const unfilled = /\[[^\]]+\]/.test(subject + body);
  const approve = mode === "approve" && !unfilled;
  const { data, error } = await sb.from("pilot_emails").update({
    subject, body, updated_at: now, ...(approve ? { status: "approved", approved_at: now, approved_by: by } : {}),
  }).eq("id", id).eq("status", "draft").select("id");
  if (error) back(error.message);
  if (!data?.length) back("That email isn't a draft any more.");
  revalidatePath("/pilots");
  if (mode === "approve" && unfilled) back("Saved, but not approved yet: fill in the parts in [brackets] first.");
  back(approve ? "Approved. It goes out at 9 AM their time on its day, or within the hour if that has passed." : "Saved as a draft.", true);
}

export async function pilotDecision(form: FormData) {
  await requireOwner();
  const id = String(form.get("id") ?? ""), d = String(form.get("decision") ?? "");
  const decision = d === "stay" || d === "stop" ? d : null;
  const sb = db();
  const { data, error } = await sb.from("pilots").update({ decision }).eq("id", id).select("founder_id,is_test");
  if (error) back(error.message);
  const p = data?.[0];
  if (decision === "stay" && p?.founder_id && !p.is_test) await sb.from("founders").update({ status: "client" }).eq("id", p.founder_id).eq("status", "pilot_paid");
  revalidatePath("/pilots");
  back(decision === "stay" ? "Marked as staying." : decision === "stop" ? "Marked as stopping. No more pilot emails go out." : "Cleared.", true);
}
