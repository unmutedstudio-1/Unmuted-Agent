"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { authClient } from "@/lib/supabase";
import { OWNER } from "@/lib/auth";

export async function sendLink(form: FormData) {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  // Same answer for any email, so the page never reveals which address is allowed.
  if (email && email === OWNER) {
    const h = await headers();
    const origin = h.get("origin") ?? `https://${h.get("host")}`;
    const sb = await authClient();
    await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback` } });
  }
  redirect("/login?sent=1");
}
