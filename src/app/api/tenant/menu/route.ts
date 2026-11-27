import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { toMenuItemDTO } from "@/lib/dto";
import { validateMenuFields, type MenuPayloadBody } from "@/lib/menu";
import type { MenuItemDTO } from "@/lib/types";

/* ------------------------------ GET: full menu list ------------------------------ */

export const GET = withAuth({ permission: "menu:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const items = await db.menuItem.findMany({
      where: { tenantId: ctx.tenantId },
      include: { category: true },
    });

    // Ordered by (category.sortOrder, item.sortOrder, name). Uncategorized
    // items float to the top so they are never buried under categories.
    items.sort((a, b) => {
      const ca = a.category?.sortOrder ?? -1;
      const cb = b.category?.sortOrder ?? -1;
      if (ca !== cb) return ca - cb;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.name.localeCompare(b.name);
    });

    const data: MenuItemDTO[] = items.map((i) => toMenuItemDTO(i, i.category));
    return NextResponse.json({ items: data });
  } catch (err) {
    console.error("[tenant/menu GET] failed", err);
    return jsonError("Failed to load menu items.", 500);
  }
});

/* ------------------------------ POST: create item ------------------------------ */

export const POST = withAuth({ permission: "menu:write", requireTenant: true }, async (req, ctx) => {
  try {
    const body = (await req.json().catch(() => null)) as MenuPayloadBody | null;

    const validated = validateMenuFields(body, true);
    if ("error" in validated) return jsonError(validated.error, 400);
    const data = validated.data;

    // Optional category must belong to this tenant.
    let category: { id: string; name: string } | null = null;
    if (typeof body?.categoryId === "string" && body.categoryId.trim()) {
      category = await db.category.findFirst({
        where: { id: body.categoryId.trim(), tenantId: ctx.tenantId },
      });
      if (!category) return jsonError("Category not found.", 400);
      data.categoryId = category.id;
    } else {
      data.categoryId = null;
    }

    const created = await db.menuItem.create({
      data: { tenantId: ctx.tenantId, ...(data as { name: string; price: number }) },
    });

    const item = toMenuItemDTO(created, category);
    return NextResponse.json({ item }, { status: 201 });
  } catch (err) {
    console.error("[tenant/menu POST] failed", err);
    return jsonError("Failed to create menu item.", 500);
  }
});
