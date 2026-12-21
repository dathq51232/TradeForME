import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });   // this browser only: a member may use the code on two devices
  return NextResponse.redirect(new URL("/login", request.url), { status: 303 });
}
