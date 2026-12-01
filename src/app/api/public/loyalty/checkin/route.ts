import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolvePublicTable } from "@/lib/public-menu";
import { getOrCreateOpenSession, withSessionLock } from "@/lib/table-session";
import { authenticateMember, tierFor } from "@/lib/loyalty";

// POST /api/public/loyalty/checkin — the signed-in member links their wallet
// to THIS table's open sitting. From that moment, the sitting's settled bill
// accrues points to them (the accrual itself happens atomically inside the
// settlement transaction).
//
// The sitting is created lazily if the table has none yet (check-in IS a
// visit-intent signal). Last check-in wins: a new member at the same table
// replaces the previous one (groups decide who collects the points).
//
// Auth: "Authorization: Bearer <loyalty token>"
// Body: { cafe, table } (deterministic QR pair) or { qrToken } (legacy)
//
//   401 missing/expired member token
//   403 member belongs to a different café
//   404 unknown/inactive table
//   200 { session, member }
export async function POST(req: Request): Promise<Response> {
  try {
    const member = await authenticateMember(req);
    if (!member.ok) {
      return NextResponse.json({ error: member.error }, { status: member.status });
    }

    const body = (await req.json().catch(() => null)) as {
      cafe?: string;
      table?: number;
      qrToken?: string;
    } | null;

    const resolved = await resolvePublicTable({
      cafe: body?.cafe,
      table: body?.table,
      token: body?.qrToken,
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: resolved.status });
    }
    const table = resolved.table;

    if (member.user.tenantId !== table.tenantId) {
      return NextResponse.json(
        { error: "This loyalty account belongs to a different café." },
        { status: 403 }
      );
    }

    // Serialize against concurrent check-ins / cart writes on the same sitting.
    const session = await getOrCreateOpenSession({ id: table.id, tenantId: table.tenantId });
    await withSessionLock(session.id, async () => {
      const again = await db.tableSession.findUnique({ where: { id: session.id } });
      if (again && again.status === "OPEN") {
        await db.tableSession.update({
          where: { id: session.id },
          data: { loyaltyUserId: member.user.id },
        });
      }
    });

    const fresh = await db.tableSession.findUnique({ where: { id: session.id } });
    const checkedIn = fresh?.loyaltyUserId === member.user.id;

    return NextResponse.json({
      session: { id: session.id, tableNumber: table.number },
      member: {
        id: member.user.id,
        name: member.user.name,
        tier: tierFor(member.user.loyaltyLifetimePoints).key,
      },
      checkedIn,
    });
  } catch (err) {
    console.error("[public/loyalty/checkin POST] failed", err);
    return NextResponse.json({ error: "Check-in failed. Please try again." }, { status: 500 });
  }
}
