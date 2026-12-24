import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { MEMBER_HOME, forMembers, memberOf } from "@/lib/member";
import { isSupabaseConfigured, supabaseEnv } from "./env";

/** Routes that need a signed-in user: everything but the front page and /login. */
export const PROTECTED = ["/charts", "/stats", "/backtest", "/dashboard", "/accounts", "/copy", "/radar", "/admin", "/bills"];

/** Refreshes the Supabase session cookie on every request and guards protected routes. */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  if (!isSupabaseConfigured()) return response;

  const { url, key } = supabaseEnv();
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(toSet) {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });

  // getClaims() verifies the JWT; do not trust getSession() on the server.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;
  if (!PROTECTED.some((p) => path === p || path.startsWith(p + "/"))) return response;

  const go = (pathname: string, search: string) => {
    const to = request.nextUrl.clone();
    to.pathname = pathname;
    to.search = search;
    const res = NextResponse.redirect(to);
    // a session renewed just above must reach the browser, or its old refresh token is already spent
    for (const c of response.cookies.getAll()) res.cookies.set(c);
    return res;
  };
  const next = `next=${encodeURIComponent(path + request.nextUrl.search)}`;
  if (!signedIn) return go("/login", `?${next}`);
  const member = memberOf(data?.claims);
  if (member?.exp != null && member.exp <= Date.now() / 1000) {
    return go("/login", `?${next}&error=${encodeURIComponent("Mã đã hết hạn. Nếu vừa được gia hạn, nhập lại mã để vào.")}`);
  }
  if (member && !forMembers(path)) return go(MEMBER_HOME, "");
  return response;
}
