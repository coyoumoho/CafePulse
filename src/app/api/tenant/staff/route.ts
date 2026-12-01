import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { jsonError, hashPassword } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { notifyRoles } from "@/lib/notifications";
import type { StaffRow, UserRole } from "@/lib/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ASSIGNABLE_ROLES: UserRole[] = ["MANAGER", "STAFF"];

function toStaffRow(u: { id: string; name: string; email: string; role: string; isActive: boolean; createdAt: Date }): StaffRow {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as UserRole,
    isActive: u.isActive,
    createdAt: u.createdAt.toISOString(),
  };
}

/** OWNER-only: list every member of the caller's café workspace (loyalty
 *  member accounts — role CUSTOMER — are managed in the Loyalty view). */
export const GET = withAuth({ permission: "staff:manage", requireTenant: true }, async (_req, ctx) => {
  const users = await db.user.findMany({
    where: { tenantId: ctx.tenantId, role: { not: "CUSTOMER" } },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });
  return NextResponse.json({ staff: users.map(toStaffRow) });
});

/** OWNER-only: invite a manager or barista to the café workspace. */
export const POST = withAuth({ permission: "staff:manage", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as {
      name?: string;
      email?: string;
      role?: string;
      password?: string;
    } | null;

    const name = String(body?.name ?? "").trim();
    const email = String(body?.email ?? "").toLowerCase().trim();
    const role = String(body?.role ?? "STAFF") as UserRole;

    if (name.length < 2 || name.length > 80) {
      return jsonError("Name must be between 2 and 80 characters.", 400);
    }
    if (!EMAIL_RE.test(email)) {
      return jsonError("Please enter a valid email address.", 400);
    }
    if (!ASSIGNABLE_ROLES.includes(role)) {
      return jsonError("Only Manager and Staff roles can be assigned.", 400);
    }

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return jsonError("A user with this email already exists.", 409);
    }

    // Either the owner sets a password, or we issue a temporary one.
    const customPassword = String(body?.password ?? "");
    if (customPassword && customPassword.length < 8) {
      return jsonError("Password must be at least 8 characters.", 400);
    }
    const tempPassword = customPassword || `cafe-${randomBytes(4).toString("hex")}`;

    const created = await db.user.create({
      data: {
        name,
        email,
        role,
        tenantId: ctx.tenantId,
        passwordHash: await hashPassword(tempPassword),
      },
    });

    await logAudit({
      actorEmail: ctx.user.email,
      actorName: ctx.user.name,
      action: "STAFF_MEMBER_ADDED",
      targetType: "user",
      targetName: created.email,
      details: `Role: ${role}. Added to ${ctx.tenant.name}.`,
    });

    // Phase 6 — a new team member joined: notify the workspace Owners
    // (the inviting owner is the actor and is excluded).
    await notifyRoles(ctx.tenantId, ["OWNER"], {
      type: "STAFF_JOINED",
      title: "New team member joined",
      message: `${created.name} (${created.email}) joined as ${role.toLowerCase()}.`,
      link: "dashboard/team",
      entityId: created.id,
      excludeUserId: ctx.user.id,
      payload: { name: created.name, role },
    });

    return NextResponse.json(
      { member: toStaffRow(created), ...(customPassword ? {} : { tempPassword }) },
      { status: 201 }
    );
  } catch (err) {
    console.error("[tenant/staff POST] failed", err);
    return jsonError("Failed to add team member.", 500);
  }
});
