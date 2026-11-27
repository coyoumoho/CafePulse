import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import type { CategoryDTO } from "@/lib/types";

// GET /api/tenant/categories — list categories (sortOrder, name) with item counts.
export const GET = withAuth({ permission: "menu:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const categories = await db.category.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { items: true } } },
    });

    const data: CategoryDTO[] = categories.map((c) => ({
      id: c.id,
      name: c.name,
      nameAr: c.nameAr,
      nameFr: c.nameFr,
      sortOrder: c.sortOrder,
      itemCount: c._count.items,
    }));

    return NextResponse.json({ categories: data });
  } catch (err) {
    console.error("[tenant/categories GET] failed", err);
    return jsonError("Failed to load categories.", 500);
  }
});

// POST /api/tenant/categories — create a trilingual category.
export const POST = withAuth({ permission: "menu:write", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as {
      name?: string;
      nameAr?: string;
      nameFr?: string;
      sortOrder?: number;
    } | null;

    const name = String(body?.name ?? "").trim();
    if (name.length < 2 || name.length > 60) {
      return jsonError("Category name must be between 2 and 60 characters.", 400);
    }
    const nameArTrimmed = String(body?.nameAr ?? "").trim();
    const nameFrTrimmed = String(body?.nameFr ?? "").trim();
    if (nameArTrimmed.length > 60 || nameFrTrimmed.length > 60) {
      return jsonError("Translated category names must be at most 60 characters.", 400);
    }
    const nameAr = nameArTrimmed || null;
    const nameFr = nameFrTrimmed || null;

    // New categories append to the end of the list unless a sortOrder is given.
    let sortOrder: number;
    if (body?.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))) {
      sortOrder = Math.max(0, Math.min(9999, Math.trunc(Number(body.sortOrder))));
    } else {
      const max = await db.category.aggregate({
        where: { tenantId: ctx.tenantId },
        _max: { sortOrder: true },
      });
      sortOrder = (max._max.sortOrder ?? -1) + 1;
    }

    const created = await db.category.create({
      data: { tenantId: ctx.tenantId, name, nameAr, nameFr, sortOrder },
    });

    const category: CategoryDTO = {
      id: created.id,
      name: created.name,
      nameAr: created.nameAr,
      nameFr: created.nameFr,
      sortOrder: created.sortOrder,
      itemCount: 0,
    };
    return NextResponse.json({ category }, { status: 201 });
  } catch (err) {
    console.error("[tenant/categories POST] failed", err);
    return jsonError("Failed to create category.", 500);
  }
});
