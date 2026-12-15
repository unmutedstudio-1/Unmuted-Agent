import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { authClient } from "@/lib/supabase";
import { OWNER } from "@/lib/auth";

// Login links that carry a one-time token (works on any device, unlike ?code= links).
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const token_hash = p.get("token_hash");
  const type = (p.get("type") ?? "magiclink") as EmailOtpType;
  const sb = await authClient();
  if (token_hash) {
    const { data, error } = await sb.auth.verifyOtp({ token_hash, type });
    if (!error && data.user?.email?.toLowerCase() === OWNER) return NextResponse.redirect(new URL("/today", request.url));
    await sb.auth.signOut();
  }
  return NextResponse.redirect(new URL("/login?error=1", request.url));
}
