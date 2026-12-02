import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withAuth } from "@/lib/rbac";
import { ensureSeeded } from "@/lib/seed";
import type { AuditEntry } from "@/lib/types";

export const GET = withAuth({ permission: "admin:read" }, async () => {
  await ensureSeeded();

  const entries = await db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 60 });

  const data: AuditEntry[] = entries.map((e) => ({
    id: e.id,
    actorEmail: e.actorEmail,
    actorName: e.actorName,
    action: e.action,
    targetType: e.targetType,
    targetName: e.targetName,
    details: e.details,
    createdAt: e.createdAt.toISOString(),
  }));

  return NextResponse.json({ entries: data });
});
