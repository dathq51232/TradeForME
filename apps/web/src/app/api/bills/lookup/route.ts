import { NextResponse, type NextRequest } from "next/server";
import { MAX_CODES, lookupCodes, readConfig, splitCodes, type LookupResponse } from "@qt/shared/bill-lookup";
import { createClient } from "@/lib/supabase/server";

// POST /api/bills/lookup {codes: ["PB…"]} — what each electricity account owes, from AppotaPay. Admins only: the answer
// names people, and a lookup may cost money. The keys (APPOTAPAY_*) never leave the server.
export async function POST(req: NextRequest) {
  const reply = (body: LookupResponse | { error: string }, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
  const supabase = await createClient();
  const { data: admin } = await supabase.rpc("is_admin");
  if (admin !== true) return reply({ error: "Chỉ admin được tra mã điện" }, 403);
  const sent = ((await req.json().catch(() => null)) as { codes?: unknown } | null)?.codes;
  const codes = Array.isArray(sent) ? splitCodes(sent.join(" ")).codes : [];
  if (!codes.length || codes.length > MAX_CODES) return reply({ error: `Mỗi lần tra từ 1 đến ${MAX_CODES} mã` }, 400);
  const cfg = readConfig(process.env);
  return reply(cfg ? { mode: cfg.mode, answers: await lookupCodes(cfg, codes) } : { mode: "off", answers: [] });
}
