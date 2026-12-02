import { NextResponse } from "next/server";
import { buildPublicMenuResponse, resolvePublicTable } from "@/lib/public-menu";

// GET /api/public/menu/[qrToken] — LEGACY customer menu entry point.
//
// QR codes printed before the deterministic-URL refactor encode
// `/#/menu/<qrToken>`; they keep resolving through this route. New QR codes
// encode `/?cafe=<slug>&table=<N>` and resolve through GET /api/public/menu
// (query params). Both paths share the exact same resolver + response
// builder, so behaviour is identical.

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ qrToken: string }> }
): Promise<Response> {
  try {
    const { qrToken } = await params;
    const resolved = await resolvePublicTable({ token: qrToken });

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
