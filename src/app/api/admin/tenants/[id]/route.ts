import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { toOrderDTO } from "@/lib/dto";
import { TRIAL_DAYS } from "@/lib/subscription";
import { PLANS, TENANT_STATUSES, type AdminTenantDetail, type TenantUserRow } from "@/lib/types";

export const GET = withAuth<{ id: string }>({ permission: "admin:read" }, async (_req, _ctx, route) => {
  const { id } = await route.params;
  const tenant = await db.tenant.findUnique({ where: { id } });
  if (!tenant) return jsonError("Tenant not found.", 404);

  const [users, owner, orderAgg, menuCount, recentOrders] = await Promise.all([
    // Phase 8 — loyalty member accounts (role CUSTOMER) are tenant program
    // data, not workspace staff: excluded from the platform user listing.
    db.user.findMany({ where: { tenantId: id, role: { not: "CUSTOMER" } }, orderBy: { createdAt: "asc" } }),
    db.user.findFirst({ where: { tenantId: id, role: "OWNER" } }),
    db.order.aggregate({ where: { tenantId: id, status: { not: "CANCELLED" } }, _count: true, _sum: { total: true } }),
    db.menuItem.count({ where: { tenantId: id } }),
    db.order.findMany({
      where: { tenantId: id },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { table: true, invoice: true },
    }),
  ]);

  const userRows: TenantUserRow[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as TenantUserRow["role"],
    createdAt: u.createdAt.toISOString(),
  }));

  const detail: AdminTenantDetail = {
    tenant: {
      id: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      status: tenant.status as AdminTenantDetail["tenant"]["status"],
      plan: tenant.plan as AdminTenantDetail["tenant"]["plan"],
      createdAt: tenant.createdAt.toISOString(),
      ownerName: owner?.name ?? "—",
      ownerEmail: owner?.email ?? "—",
      userCount: users.length,
      orderCount: orderAgg._count,
      revenue: Math.round((orderAgg._sum.total ?? 0) * 100) / 100,
    },
    users: userRows,
    menuCount,
    recentOrders: recentOrders.map(toOrderDTO),
  };

  return NextResponse.json(detail);
});

export const PATCH = withAuth<{ id: string }>({ permission: "admin:write" }, async (req, ctx, route) => {
  const { id } = await route.params;
  const tenant = await db.tenant.findUnique({ where: { id } });
  if (!tenant) return jsonError("Tenant not found.", 404);

  const body = (await req.json().catch(() => null)) as { action?: string; plan?: string } | null;
  const action = String(body?.action ?? "");

  let status: string | undefined;
  let plan: string | undefined;
  let auditAction: string;
  let details = "";
  // #54 — activation from PENDING_VERIFICATION starts a FRESH 14-day trial
  // window (the member never loses trial days to the verification wait).
  let resetTrial: Date | null = null;

  switch (action) {
    case "activate":
      if (tenant.status === "PENDING_VERIFICATION") {
        // One-click "Activate Workspace": pending verification cleared.
        status = "TRIAL";
        resetTrial = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
        auditAction = "WORKSPACE_ACTIVATED";
        details = "Pending verification cleared — workspace activated (14-day trial window started).";
      } else {
        status = "ACTIVE";
        auditAction = "TENANT_ACTIVATED";
        details = "Workspace reactivated.";
      }
      break;
    case "suspend":
      status = "SUSPENDED";
      auditAction = "TENANT_SUSPENDED";
      details = "Workspace suspended. Staff access is blocked until reactivated.";
      break;
    case "trial":
      status = "TRIAL";
      auditAction = "TENANT_SET_TRIAL";
      details = "Workspace moved back to trial.";
      break;
    case "set-plan":
      if (!PLANS.includes(String(body?.plan) as never)) {
        return jsonError("Invalid plan.", 400);
      }
      plan = String(body?.plan);
      auditAction = "PLAN_CHANGED";
      details = `Plan changed to ${plan}.`;
      break;
    default:
      return jsonError("Unknown action. Use activate | suspend | trial | set-plan.", 400);
  }

  if (status && !TENANT_STATUSES.includes(status as never)) {
    return jsonError("Invalid status.", 400);
  }

  const updated = await db.tenant.update({
    where: { id },
    data: {
      ...(status ? { status } : {}),
      ...(plan ? { plan } : {}),
      ...(resetTrial ? { trialEndsAt: resetTrial } : {}),
    },
  });

  await logAudit({
    actorEmail: ctx.user.email,
    actorName: ctx.user.name,
    action: auditAction,
    targetType: "tenant",
    targetName: updated.name,
    details,
  });

  return NextResponse.json({
    tenant: {
      id: updated.id,
      name: updated.name,
      slug: updated.slug,
      status: updated.status,
      plan: updated.plan,
      createdAt: updated.createdAt.toISOString(),
    },
  });
});
