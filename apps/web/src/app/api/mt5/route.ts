import { NextResponse, type NextRequest } from "next/server";
import { SYMBOLS } from "@qt/shared/market";
import { mt5Minutes } from "@/lib/market";

// GET /api/mt5?symbol=XAUUSD — the last minutes of prices the master EA sent, which the browser sets the Binance
// price against (mt5-price.ts). Market prices only, as in /api/bars.
export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "").toUpperCase();
  if (!SYMBOLS[symbol]?.broker) return NextResponse.json({ error: `Symbol không hỗ trợ: ${symbol}` }, { status: 400 });
  try {
    return NextResponse.json({ bars: await mt5Minutes(symbol, 30) }, { headers: { "Cache-Control": "public, s-maxage=20, stale-while-revalidate=20" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
