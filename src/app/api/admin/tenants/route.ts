import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { jsonError, hashPassword, toTenantInfo } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { ensureSeeded } from "@/lib/seed";
import { logAudit } from "@/lib/audit";
import type { AdminTenantRow, Plan, TenantStatus } from "@/lib/types";

export const GET = withAuth({ permission: "admin:read" }, async (req) => {
  try {
    await ensureSeeded();
    const q = (req.nextUrl.searchParams.get("q") ?? "").toLowerCase().trim();

    const tenants = await db.tenant.findMany({ orderBy: { createdAt: "desc" } });

    const [owners, userCounts, orderAggs] = await Promise.all([
      db.user.findMany({ where: { role: "OWNER" }, select: { tenantId: true, name: true, email: true } }),
      // Phase 8 — loyalty members (role CUSTOMER) are program data, not
      // workspace accounts: excluded from the platform's user counts.
      db.user.groupBy({
        by: ["tenantId"],
        _count: true,
        where: { tenantId: { not: null }, role: { not: "CUSTOMER" } },
      }),
      db.order.groupBy({
        by: ["tenantId"],
        _count: true,
        _sum: { total: true },
        where: { status: { not: "CANCELLED" } },
      }),
    ]);

    const ownerByTenant = new Map(owners.map((o) => [o.tenantId, o]));
    const userCountByTenant = new Map(userCounts.map((g) => [g.tenantId, g._count]));
    const orderAggByTenant = new Map(orderAggs.map((g) => [g.tenantId, g]));

    let rows: AdminTenantRow[] = tenants.map((t) => {
      const owner = ownerByTenant.get(t.id);
      const agg = orderAggByTenant.get(t.id);
      return {
        id: t.id,
        name: t.name,
        slug: t.slug,
        status: t.status as TenantStatus,
        plan: t.plan as Plan,
        createdAt: t.createdAt.toISOString(),
        ownerName: owner?.name ?? "—",
        ownerEmail: owner?.email ?? "—",
        userCount: userCountByTenant.get(t.id) ?? 0,
        orderCount: agg?._count ?? 0,
        revenue: Math.round((agg?._sum.total ?? 0) * 100) / 100,
      };
    });

    if (q) {
      rows = rows.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.slug.includes(q) ||
          r.ownerName.toLowerCase().includes(q) ||
          r.ownerEmail.toLowerCase().includes(q)
      );
    }

    return NextResponse.json({ tenants: rows });
  } catch (err) {
    console.error("[admin/tenants GET] failed", err);
    return jsonError("Failed to load tenants.", 500);
  }
});

/** Super admin manually provisions a new café workspace + its owner account. */
export const POST = withAuth({ permission: "admin:write" }, async (req, ctx) => {
  try {
    await ensureSeeded();
    const body = (await req.json().catch(() => null)) as {
      cafeName?: string;
      ownerName?: string;
      ownerEmail?: string;
      plan?: string;
    } | null;

    const cafeName = String(body?.cafeName ?? "").trim();
    const ownerName = String(body?.ownerName ?? "").trim();
    const ownerEmail = String(body?.ownerEmail ?? "").toLowerCase().trim();
    const plan = ["FREE", "PRO", "ENTERPRISE"].includes(String(body?.plan)) ? String(body?.plan) : "FREE";

    if (cafeName.length < 2) return jsonError("Café name must be at least 2 characters.", 400);
    if (ownerName.length < 2) return jsonError("Owner name must be at least 2 characters.", 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) return jsonError("Please enter a valid owner email.", 400);

    const existing = await db.user.findUnique({ where: { email: ownerEmail } });
    if (existing) return jsonError("A user with this email already exists.", 409);

    const baseSlug =
      cafeName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "cafe";
    let slug = baseSlug;
    for (let i = 0; i < 6; i++) {
      if (!(await db.tenant.findUnique({ where: { slug } }))) break;
      slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const tempPassword = `cafe-${randomBytes(4).toString("hex")}`;

    const tenant = await db.tenant.create({
      data: { name: cafeName, slug, status: "ACTIVE", plan },
    });
    await db.user.create({
      data: {
        name: ownerName,
        email: ownerEmail,
        role: "OWNER",
        tenantId: tenant.id,
        passwordHash: await hashPassword(tempPassword),
      },
    });

    await logAudit({
      actorEmail: ctx.user.email,
      actorName: ctx.user.name,
      action: "TENANT_CREATED",
      targetType: "tenant",
      targetName: tenant.name,
      details: `Plan: ${plan}. Owner: ${ownerEmail} (temporary password issued).`,
    });

    return NextResponse.json(
      { tenant: toTenantInfo(tenant), ownerEmail, tempPassword },
      { status: 201 }
    );
  } catch (err) {
    console.error("[admin/tenants POST] failed", err);
    return jsonError("Failed to create tenant.", 500);
  }
});
