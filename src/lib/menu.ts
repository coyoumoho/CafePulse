// Menu item payload validation shared by POST /api/tenant/menu and
// PATCH /api/tenant/menu/[id] — a single source of truth for field rules.

import { round2 } from "@/lib/dto";

export interface MenuPayloadBody {
  name?: string;
  nameAr?: string;
  nameFr?: string;
  description?: string;
  descriptionAr?: string;
  descriptionFr?: string;
  categoryId?: string | null;
  price?: number;
  imageUrl?: string;
  available?: boolean;
  trackStock?: boolean;
  stockCount?: number;
  lowStockAt?: number;
  sortOrder?: number;
}

/**
 * Validates a (partial) menu-item payload against the Phase 2 rules:
 * name 2–60, price 0.01–10000, descriptions ≤ 300, stock ints, etc.
 *
 * `requireCore = true` (POST) forces name + price to be present.
 * With `requireCore = false` (PATCH) only the provided fields are checked —
 * a price-only PATCH performs no other validation and stays fast.
 *
 * Returns Prisma-ready `data`, or a human-readable error message.
 */
export function validateMenuFields(
  body: MenuPayloadBody | null,
  requireCore: boolean
): { data: Record<string, unknown> } | { error: string } {
  const data: Record<string, unknown> = {};

  if (body?.name !== undefined || requireCore) {
    const name = String(body?.name ?? "").trim();
    if (name.length < 2 || name.length > 60) {
      return { error: "Item name must be between 2 and 60 characters." };
    }
    data.name = name;
  }
  if (typeof body?.nameAr === "string") {
    const nameAr = body.nameAr.trim();
    if (nameAr.length > 60) return { error: "Arabic name must be at most 60 characters." };
    data.nameAr = nameAr || null;
  }
  if (typeof body?.nameFr === "string") {
    const nameFr = body.nameFr.trim();
    if (nameFr.length > 60) return { error: "French name must be at most 60 characters." };
    data.nameFr = nameFr || null;
  }

  if (typeof body?.description === "string") {
    const description = body.description.trim();
    if (description.length > 300) return { error: "Description must be at most 300 characters." };
    data.description = description || null;
  }
  if (typeof body?.descriptionAr === "string") {
    const v = body.descriptionAr.trim();
    if (v.length > 300) return { error: "Arabic description must be at most 300 characters." };
    data.descriptionAr = v || null;
  }
  if (typeof body?.descriptionFr === "string") {
    const v = body.descriptionFr.trim();
    if (v.length > 300) return { error: "French description must be at most 300 characters." };
    data.descriptionFr = v || null;
  }

  if (body?.price !== undefined || requireCore) {
    const price = Number(body?.price);
    if (!Number.isFinite(price) || price < 0.01 || price > 10000) {
      return { error: "Price must be between 0.01 and 10000." };
    }
    data.price = round2(price);
  }

  if (typeof body?.imageUrl === "string") {
    const imageUrl = body.imageUrl.trim();
    if (imageUrl.length > 500) return { error: "Image URL must be at most 500 characters." };
    data.imageUrl = imageUrl || null;
  }

  if (typeof body?.available === "boolean") data.available = body.available;
  if (typeof body?.trackStock === "boolean") data.trackStock = body.trackStock;

  // Stock fields: validated whenever provided; sensible Prisma-level defaults
  // (stockCount 0, lowStockAt 5) exist in the schema for creates.
  if (body?.stockCount !== undefined) {
    const value = Number(body.stockCount);
    if (!Number.isInteger(value) || value < 0 || value > 1000000) {
      return { error: "Stock count must be an integer between 0 and 1000000." };
    }
    data.stockCount = value;
  }
  if (body?.lowStockAt !== undefined) {
    const value = Number(body.lowStockAt);
    if (!Number.isInteger(value) || value < 0 || value > 1000000) {
      return { error: "Low-stock threshold must be an integer between 0 and 1000000." };
    }
    data.lowStockAt = value;
  }

  if (body?.sortOrder !== undefined) {
    const value = Number(body.sortOrder);
    if (!Number.isInteger(value) || value < 0 || value > 9999) {
      return { error: "Sort order must be an integer between 0 and 9999." };
    }
    data.sortOrder = value;
  }

  return { data };
}
