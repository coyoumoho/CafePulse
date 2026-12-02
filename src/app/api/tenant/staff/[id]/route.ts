import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { jsonError, hashPassword, revokeAllUserTokens } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { notifyRoles, notifyUser } from "@/lib/notifications";
import type { UserRole } from "@/lib/types";

const ASSIGNABLE_ROLES: UserRole[] = ["MANAGER", "STAFF"];

/**
 * Loads the staff member the Owner wants to manage and enforces the
 * multi-tenant boundary + target protections:
 *  - the target must belong to the caller's café workspace (404 otherwise,
 *    never leaking that the account exists in another workspace)
 *  - Owners cannot manage other Owners or platform Super Admins
 *  - Owners cannot lock themselves out (self role/status changes, removal)
 */
async function loadManageableTarget(id: string, ctx: { user: { id: string }; tenantId: string }) {
  const target = await db.user.findUnique({ where: { id } });
  if (!target || target.tenantId !== ctx.tenantId) {
    return { error: jsonError("Team member not found.", 404) };
  }
  if (target.role !== "MANAGER" && target.role !== "STAFF") {
    return {
      error: jsonError("Only managers and staff members can be managed here.", 403),
    };
  }
  if (target.id === ctx.user.id) {
    return {
      error: jsonError("You cannot change your own role, status, or password here.", 400),
    };
  }
  return { target };
}

export const PATCH = withAuth<{ id: string }>(
  { permission: "staff:manage", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const loaded = await loadManageableTarget(id, ctx);
    if (loaded.error) return loaded.error;
    const target = loaded.target;

    const body = (await req.json().catch(() => null)) as { action?: string; role?: string } | null;
    const action = String(body?.action ?? "");

    switch (action) {
      case "set-role": {
        const role = String(body?.role ?? "") as UserRole;
        if (!ASSIGNABLE_ROLES.includes(role)) {
          return jsonError("Only Manager and Staff roles can be assigned.", 400);
        }
        if (role === target.role) {
          return jsonError(`${target.name} already has the ${role.toLowerCase()} role.`, 400);
        }
        const updated = await db.user.update({ where: { id }, data: { role } });
        // Note: role changes apply immediately — withAuth() re-reads the role
        // from the database on every request, so their privileges change on
        // their very next API call.
        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "STAFF_ROLE_CHANGED",
          targetType: "user",
          targetName: updated.email,
          details: `Role changed ${target.role} -> ${role} in ${ctx.tenant.name}.`,
        });

        // Phase 6 — a team member's role was modified: notify the workspace
        // Owners (actor excluded) and the affected member themselves.
        await notifyRoles(ctx.tenantId, ["OWNER"], {
          type: "STAFF_ROLE_CHANGED",
          title: "Team role changed",
          message: `${updated.name}'s role changed from ${target.role.toLowerCase()} to ${role.toLowerCase()}.`,
          link: "dashboard/team",
          entityId: updated.id,
          excludeUserId: ctx.user.id,
          payload: { name: updated.name, from: target.role, to: role },
        });
        await notifyUser(ctx.tenantId, updated.id, {
          type: "STAFF_ROLE_CHANGED",
          title: "Your role was changed",
          message: `Your role changed from ${target.role.toLowerCase()} to ${role.toLowerCase()}.`,
          link: "dashboard",
          entityId: updated.id,
          payload: { name: updated.name, from: target.role, to: role, self: 1 },
        });

        return NextResponse.json({
          member: {
            id: updated.id,
            name: updated.name,
            email: updated.email,
            role: updated.role as UserRole,
            isActive: updated.isActive,
            createdAt: updated.createdAt.toISOString(),
          },
        });
      }

      case "deactivate": {
        if (!target.isActive) {
          return jsonError(`${target.name} is already deactivated.`, 400);
        }
        const updated = await db.user.update({ where: { id }, data: { isActive: false } });
        // Kill every live session immediately: refresh tokens are revoked and
        // withAuth() rejects deactivated accounts on their next request.
        await revokeAllUserTokens(id);
        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "STAFF_DEACTIVATED",
          targetType: "user",
          targetName: updated.email,
          details: `Access revoked and sessions terminated in ${ctx.tenant.name}.`,
        });
        return NextResponse.json({
          member: {
            id: updated.id,
            name: updated.name,
            email: updated.email,
            role: updated.role as UserRole,
            isActive: updated.isActive,
            createdAt: updated.createdAt.toISOString(),
          },
        });
      }

      case "activate": {
        if (target.isActive) {
          return jsonError(`${target.name} is already active.`, 400);
        }
        const updated = await db.user.update({ where: { id }, data: { isActive: true } });
        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "STAFF_ACTIVATED",
          targetType: "user",
          targetName: updated.email,
          details: `Account reactivated in ${ctx.tenant.name}.`,
        });
        return NextResponse.json({
          member: {
            id: updated.id,
            name: updated.name,
            email: updated.email,
            role: updated.role as UserRole,
            isActive: updated.isActive,
            createdAt: updated.createdAt.toISOString(),
          },
        });
      }

      case "reset-password": {
        const tempPassword = `cafe-${randomBytes(4).toString("hex")}`;
        // Phase 9 — the temp hash + the session-revocation epoch are written
        // atomically: every access token minted before this instant is dead
        // on its very next request (withAuth checks sessionsRevokedAt).
        await db.user.update({
          where: { id },
          data: {
            passwordHash: await hashPassword(tempPassword),
            sessionsRevokedAt: new Date(),
          },
        });
        // Force re-authentication everywhere: all sessions are terminated
        // (REVOKED_ALL — grace-proof, no multi-tab window).
        await revokeAllUserTokens(id);
        await logAudit({
          actorEmail: ctx.user.email,
          actorName: ctx.user.name,
          action: "STAFF_PASSWORD_RESET",
          targetType: "user",
          targetName: target.email,
          details: `Temporary password issued and sessions terminated in ${ctx.tenant.name}.`,
        });
        return NextResponse.json({ tempPassword });
      }

      default:
        return jsonError("Unknown action. Use set-role | deactivate | activate | reset-password.", 400);
    }
  }
);

export const DELETE = withAuth<{ id: string }>(
  { permission: "staff:manage", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const loaded = await loadManageableTarget(id, ctx);
    if (loaded.error) return loaded.error;
    const target = loaded.target;

    await db.user.delete({ where: { id } }); // refresh tokens cascade-delete

    await logAudit({
      actorEmail: ctx.user.email,
      actorName: ctx.user.name,
      action: "STAFF_REMOVED",
      targetType: "user",
      targetName: target.email,
      details: `Removed from ${ctx.tenant.name}.`,
    });
    return NextResponse.json({ ok: true });
  }
);
