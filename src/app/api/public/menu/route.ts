import { NextResponse } from "next/server";
import { buildPublicMenuResponse, resolvePublicTable } from "@/lib/public-menu";

// GET /api/public/menu?cafe=<slug>&table=<number>  (deterministic QR routing)
// GET /api/public/menu?token=<qrToken>              (legacy fallback)
//
// The customer digital menu for a table QR. Public: NO auth (never behind
// the edge middleware pre-gate). This is the endpoint the deterministic QR
// URLs (`/?cafe=<slug>&table=<N>`) resolve to — the café slug + table number
// pair uniquely identifies ONE table of ONE tenant, so the guest lands on a
// menu exclusively bound to that table and every order they place is tied to
// that table's row (→ kitchen display routing).
//
//   400 malformed cafe/table
//   404 unknown café/table or deactivated table
//   410 suspended café
//   200 PublicMenuResponse

export async function GET(req: Request): Promise<Response> {
  try {
    const params = new URL(req.url).searchParams;
    const resolved = await resolvePublicTable({
      cafe: params.get("cafe") ?? undefined,
      table: params.get("table") ?? undefined,
      token: params.get("token") ?? undefined,
    });

    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }

    const data = await buildPublicMenuResponse(resolved.table);
    return NextResponse.json(data);
  } catch (err) {
    console.error("[public/menu GET] failed", err);
    return NextResponse.json({ error: "Failed to load the menu." }, { status: 500 });
  }
}
