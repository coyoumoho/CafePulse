import { NextResponse } from "next/server";
import { authenticateMember, buildLoyaltyProfileResponse } from "@/lib/loyalty";

// GET /api/public/loyalty/profile — the signed-in member's wallet payload:
// profile (balance, tier, visits), the café's active rewards catalog with an
// affordability hint, and the 20 most recent ledger entries.
//
// Auth: "Authorization: Bearer <loyalty token>" (JWT typ "loyalty" —
// cryptographically distinct from staff access tokens and rejected by every
// staff API surface).
//
//   401 missing/expired/invalid token
//   200 LoyaltyProfileResponse
export async function GET(req: Request): Promise<Response> {
  try {
    const member = await authenticateMember(req);
    if (!member.ok) {
      return NextResponse.json({ error: member.error }, { status: member.status });
    }

    const profile = await buildLoyaltyProfileResponse(member.user);
    return NextResponse.json(profile);
  } catch (err) {
    console.error("[public/loyalty/profile GET] failed", err);
    return NextResponse.json({ error: "Failed to load your loyalty profile." }, { status: 500 });
  }
}
