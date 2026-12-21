// POST /functions/v1/member-codes — makes the codes members sign in with. Called by the admin page with the admin's
// session. See ../_shared/members.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import { route } from "../_shared/ea.ts";
import { memberCodes } from "../_shared/members.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const userOf = async (token: string) => {
  const { data, error } = await db.auth.getUser(token);
  return error ? null : data.user?.id ?? null;
};

Deno.serve(route((req) => memberCodes(req, { db, admin: db.auth.admin, userOf })));
