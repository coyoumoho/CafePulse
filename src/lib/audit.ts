import { db } from "@/lib/db";

/** Best-effort audit logging for super-admin platform actions. Never throws. */
export async function logAudit(entry: {
  actorEmail: string;
  actorName: string;
  action: string;
  targetType?: string;
  targetName?: string;
  details?: string;
}): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        actorEmail: entry.actorEmail,
        actorName: entry.actorName,
        action: entry.action,
        targetType: entry.targetType ?? null,
        targetName: entry.targetName ?? null,
        details: entry.details ?? null,
      },
    });
  } catch (err) {
    console.error("[audit] failed to write audit log", err);
  }
}
