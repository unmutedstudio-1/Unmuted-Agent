"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/supabase";

// 10.4: the next test starts only after Abhinav reads version B and approves it. Variants change
// wording only; the agent never invents new offer terms.
const OFFER = /\$|price|refund|money back|guarantee|spots?|capacity|\d+ (?:founders|pilots|clients)/i;

export async function approveExperiment(form: FormData) {
  const by = await requireOwner();
  const id = String(form.get("id") ?? "");
  const b = String(form.get("variant_b") ?? "").trim().replace(/—/g, ",");
  if (!b) redirect("/settings?error=" + encodeURIComponent("Write version B first."));
  if (OFFER.test(b)) redirect("/settings?error=" + encodeURIComponent("Tests change wording only: no price, refund, guarantee or capacity in version B."));
  const sb = db();
  const { data: running } = await sb.from("experiments").select("id").eq("status", "running").limit(1);
  if (running?.length) redirect("/settings?error=" + encodeURIComponent("One test at a time: the current test is still running."));
  const { error } = await sb.from("experiments").update({ variant_b: b, status: "running", approved_at: new Date().toISOString(), note: `Approved by ${by}` })
    .eq("id", id).eq("status", "planned");
  if (error) redirect("/settings?error=" + encodeURIComponent(error.message));
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}
