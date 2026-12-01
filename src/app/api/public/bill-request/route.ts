import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { notifyRoles } from "@/lib/notifications";
import { resolvePublicTable } from "@/lib/public-menu";
import { findOpenSession } from "@/lib/table-session";

// POST /api/public/bill-request — a QR guest asks for the bill.
//
// Public (NO auth, exactly like placing an order): the request is resolved to
// the table row behind the deterministic (cafe slug, table number) pair — or
// a legacy QR token — and fanned out to the workspace's waiters, managers and
// owners as a BILL_REQUESTED notification with the table number, delivered
// in realtime and persisted in every recipient's notification center.
//
// Deduped per table for 5 minutes (a table spamming the button re-alerts at
// most once per window), and rate-guarded to tables with an OPEN sitting.
//
//   400 invalid payload / no active sitting for this table
//   404 café/table unknown or deactivated
//   410 café suspended
//   200 { ok: true, table: { number } }

const REQUEST_DEDUPE_MS = 5 * 60 * 1000;

export async function POST(req: Request): Promise<Response> {
  try {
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

    // A bill request only makes sense while the table has an open sitting.
    const session = await findOpenSession(table.id);
    if (!session) {
      return NextResponse.json(
        { error: "No active sitting at this table — there is nothing to settle yet." },
        { status: 400 }
      );
    }

    const sent = await notifyRoles(table.tenantId, ["STAFF", "MANAGER", "OWNER"], {
      type: "BILL_REQUESTED",
      title: `Table ${table.number} requests the bill`,
      message: `The guests at table ${table.number} asked for the bill.`,
      link: "dashboard/tables",
      entityId: table.id,
      dedupeMs: REQUEST_DEDUPE_MS,
      payload: { table: table.number },
    });

    return NextResponse.json({
      ok: true,
      table: { number: table.number },
      // Deduped inside the window — the staff was already alerted moments ago.
      alerted: sent.length > 0,
    });
  } catch (err) {
    console.error("[public/bill-request POST] failed", err);
    return NextResponse.json({ error: "Failed to send the bill request." }, { status: 500 });
  }
}
