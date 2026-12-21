import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabaseEnv } from "./env";

/** Supabase client acting as the signed-in user (RLS applies). Use in Server Components, actions and route handlers. */
export async function createClient() {
  // connection() first: it marks the caller as request-time, so prerendering reaches neither the env check nor the
  // clock (a session's end is compared with it). cookies() alone no longer does: a prefetch may resolve it.
  await connection();
  const cookieStore = await cookies();
  const { url, key } = supabaseEnv();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(toSet) {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there. The proxy refreshes the session.
        }
      },
    },
  });
}
