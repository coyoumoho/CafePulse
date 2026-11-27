import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import type { CategoryDTO } from "@/lib/types";

async function findOwnedCategory(id: string, tenantId: string) {
  const category = await db.category.findUnique({ where: { id } });
  if (!category || category.tenantId !== tenantId) return null;
  return category;
}

// PATCH /api/tenant/categories/[id] — rename / reorder a category.
export const PATCH = withAuth<{ id: string }>(
  { permission: "menu:write", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const category = await findOwnedCategory(id, ctx.tenantId);
    if (!category) return jsonError("Category not found.", 404);

    try {
      const body = (await req.json().catch(() => null)) as {
        name?: string;
        nameAr?: string;
        nameFr?: string;
        sortOrder?: number;
      } | null;

      const data: Record<string, unknown> = {};

      if (body?.name !== undefined) {
        const name = String(body.name).trim();
        if (name.length < 2 || name.length > 60) {
          return jsonError("Category name must be between 2 and 60 characters.", 400);
        }
        data.name = name;
      }
      if (typeof body?.nameAr === "string") data.nameAr = body.nameAr.trim() || null;
      if (typeof body?.nameFr === "string") data.nameFr = body.nameFr.trim() || null;
      if (body?.sortOrder !== undefined) {
        const sortOrder = Number(body.sortOrder);
        if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999) {
          return jsonError("Sort order must be an integer between 0 and 9999.", 400);
        }
        data.sortOrder = sortOrder;
      }

      if (Object.keys(data).length === 0) {
        return jsonError("Nothing to update.", 400);
      }

      const updated = await db.category.update({
        where: { id },
        data,
        include: { _count: { select: { items: true } } },
      });

      const dto: CategoryDTO = {
        id: updated.id,
        name: updated.name,
        nameAr: updated.nameAr,
        nameFr: updated.nameFr,
        sortOrder: updated.sortOrder,
        itemCount: updated._count.items,
      };
      return NextResponse.json({ category: dto });
    } catch (err) {
      console.error("[tenant/categories PATCH] failed", err);
      return jsonError("Failed to update category.", 500);
    }
  }
);

// DELETE /api/tenant/categories/[id] — 409 while menu items still reference it.
export const DELETE = withAuth<{ id: string }>(
  { permission: "menu:write", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const category = await findOwnedCategory(id, ctx.tenantId);
    if (!category) return jsonError("Category not found.", 404);

    try {
      const itemCount = await db.menuItem.count({ where: { categoryId: id } });
      if (itemCount > 0) {
        return jsonError(
          `This category still contains ${itemCount} menu item${itemCount === 1 ? "" : "s"}. Move or delete them first.`,
          409
        );
      }

      await db.category.delete({ where: { id } });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/categories DELETE] failed", err);
      return jsonError("Failed to delete category.", 500);
    }
  }
);
