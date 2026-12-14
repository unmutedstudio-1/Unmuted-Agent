import { redirect } from "next/navigation";
import { io } from "next/cache";
import { authClient } from "./supabase";

export const OWNER = (process.env.OWNER_EMAIL ?? "").toLowerCase();

/** Every page and action calls this first: only the owner's account gets through. */
export async function requireOwner(): Promise<string> {
  await io();   // the login library reads the clock (token expiry): always at request time
  const sb = await authClient();
  const { data } = await sb.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  if (!email || !OWNER || email !== OWNER) {
    if (data.user) await sb.auth.signOut();
    redirect("/login");
  }
  return email;
}
