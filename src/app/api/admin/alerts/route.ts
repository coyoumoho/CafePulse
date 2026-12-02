import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAuth } from "@/lib/rbac";
import { ensureSeeded } from "@/lib/seed";
import type {
  AdminAlertChannel,
  AdminAlertDTO,
  AdminAlertDelivery,
  AdminAlertKind,
  AdminAlertsResponse,
} from "@/lib/types";

const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const VALID_KINDS = new Set<AdminAlertKind>(["REGISTRATION", "PAYMENT_SUBMISSION"]);
const VALID_CHANNELS = new Set<AdminAlertChannel>(["EMAIL", "SMS"]);

/**
 * GET /api/admin/alerts — the Super Admin's multi-channel immediate-alert
 * feed (#54). Returns the latest dispatches (newest first) with a kind /
 * channel filter, plus a 24h recentCount that powers the live nav badge.
 */
export const GET = withAuth({ permission: "admin:read" }, async (req) => {
  try {
    await ensureSeeded();

    const params = req.nextUrl.searchParams;
    const limitRaw = Number(params.get("limit"));
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 200) : 100;
    const kindParam = (params.get("kind") ?? "").toUpperCase() as AdminAlertKind;
    const channelParam = (params.get("channel") ?? "").toUpperCase() as AdminAlertChannel;
    const kind = VALID_KINDS.has(kindParam) ? kindParam : undefined;
    const channel = VALID_CHANNELS.has(channelParam) ? channelParam : undefined;

    const where = {
      ...(kind ? { kind } : {}),
      ...(channel ? { channel } : {}),
    };

    const [rows, recentCount] = await Promise.all([
      db.adminAlert.findMany({ where, orderBy: { createdAt: "desc" }, take: limit }),
      db.adminAlert.count({ where: { createdAt: { gt: new Date(Date.now() - RECENT_WINDOW_MS) } } }),
    ]);

    const alerts: AdminAlertDTO[] = rows.map((a) => ({
      id: a.id,
      kind: a.kind as AdminAlertKind,
      channel: a.channel as AdminAlertChannel,
      recipient: a.recipient,
      subject: a.subject,
      body: a.body,
      tenantId: a.tenantId,
      tenantName: a.tenantName,
      payload: safeParse(a.payloadJson),
      status: a.status as AdminAlertDelivery,
      deliveredAt: a.deliveredAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
    }));

    const res: AdminAlertsResponse = { alerts, recentCount };
    return NextResponse.json(res);
  } catch (err) {
    console.error("[admin/alerts GET] failed", err);
    return NextResponse.json({ error: "Failed to load alerts." }, { status: 500 });
  }
});

function safeParse(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
