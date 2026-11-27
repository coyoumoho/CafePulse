import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toMenuItemDTO } from "@/lib/dto";
import { validateMenuFields, type MenuPayloadBody } from "@/lib/menu";

// PATCH /api/tenant/menu/[id] — partial update. A price-only body performs
// no other validation (fast path for realtime price adjustments).
export const PATCH = withAuth<{ id: string }>(
  { permission: "menu:write", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const item = await db.menuItem.findUnique({ where: { id } });
    if (!item || item.tenantId !== ctx.tenantId) {
      return jsonError("Menu item not found.", 404);
    }

    try {
      const body = (await req.json().catch(() => null)) as MenuPayloadBody | null;

      const validated = validateMenuFields(body, false);
      if ("error" in validated) return jsonError(validated.error, 400);
      const data = validated.data;

      // Category re-assignment: the target must belong to this tenant.
      if (body?.categoryId !== undefined) {
        if (typeof body.categoryId === "string" && body.categoryId.trim()) {
          const category = await db.category.findFirst({
            where: { id: body.categoryId.trim(), tenantId: ctx.tenantId },
          });
          if (!category) return jsonError("Category not found.", 400);
          data.categoryId = category.id;
        } else {
          data.categoryId = null;
        }
      }

      if (Object.keys(data).length === 0 && body?.categoryId === undefined) {
        return jsonError("Nothing to update.", 400);
      }

      const updated = await db.menuItem.update({
        where: { id },
        data,
        include: { category: true },
      });

      return NextResponse.json({ item: toMenuItemDTO(updated, updated.category) });
    } catch (err) {
      console.error("[tenant/menu PATCH] failed", err);
      return jsonError("Failed to update menu item.", 500);
    }
  }
);

// DELETE /api/tenant/menu/[id] — permanently remove an item (OWNER only).
export const DELETE = withAuth<{ id: string }>(
  { permission: "menu:delete", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const item = await db.menuItem.findUnique({ where: { id } });
    if (!item || item.tenantId !== ctx.tenantId) {
      return jsonError("Menu item not found.", 404);
    }

    try {
      await db.menuItem.delete({ where: { id } });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/menu DELETE] failed", err);
      return jsonError("Failed to delete menu item.", 500);
    }
  }
);
