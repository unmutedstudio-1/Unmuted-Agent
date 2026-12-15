import { NextResponse, type NextRequest } from "next/server";
import { authClient } from "@/lib/supabase";
import { OWNER } from "@/lib/auth";

// The email link lands here. Swap the code for a session, then check it's the owner.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const sb = await authClient();
  if (code) {
    const { data, error } = await sb.auth.exchangeCodeForSession(code);
    if (!error && data.user?.email?.toLowerCase() === OWNER) return NextResponse.redirect(new URL("/today", request.url));
    await sb.auth.signOut();
  }
  return NextResponse.redirect(new URL("/login?error=1", request.url));
}
