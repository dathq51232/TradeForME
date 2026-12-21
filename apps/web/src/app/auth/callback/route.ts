import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { NEW_PASSWORD, safeNext } from "@/lib/member";

// Email confirmation / OAuth redirect target: trade the one-time code for a session cookie.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"), "/dashboard");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${next}`);
  }
  const [mode, problem] = next === NEW_PASSWORD
    ? ["forgot", "Liên kết đã hết hạn, đã dùng rồi, hoặc được mở ở trình duyệt khác. Gửi lại liên kết và mở nó trong chính trình duyệt này."]
    : ["email", "Liên kết không hợp lệ hoặc đã hết hạn."];
  return NextResponse.redirect(`${origin}/login?mode=${mode}&error=${encodeURIComponent(problem)}`);
}
