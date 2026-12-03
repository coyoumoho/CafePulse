import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { CURRENCIES, type TenantSettingsDTO } from "@/lib/types";

function toSettingsDTO(t: {
  name: string;
  address: string | null;
  phone: string | null;
  currency: string;
  taxRate: number;
  autoPrintOnOrder: boolean;
  autoPrintOnSettle: boolean;
  idleTableAlertMin: number;
  wasteAlertCost: number;
  enableNewOrderAlerts: boolean;
}): TenantSettingsDTO {
  return {
    name: t.name,
    address: t.address,
    phone: t.phone,
    currency: t.currency,
    taxRate: t.taxRate,
    autoPrintOnOrder: t.autoPrintOnOrder,
    autoPrintOnSettle: t.autoPrintOnSettle,
    idleTableAlertMin: t.idleTableAlertMin,
    wasteAlertCost: t.wasteAlertCost,
    enableNewOrderAlerts: t.enableNewOrderAlerts,
  };
}

// GET /api/tenant/settings — TenantSettingsDTO for the settings view.
export const GET = withAuth({ permission: "settings:read", requireTenant: true }, async (_req, ctx) => {
  try {
    const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
    if (!tenant) return jsonError("Café workspace not found.", 404);
    return NextResponse.json({ settings: toSettingsDTO(tenant) });
  } catch (err) {
    console.error("[tenant/settings GET] failed", err);
    return jsonError("Failed to load settings.", 500);
  }
});

// PATCH /api/tenant/settings — OWNER only (settings:write). Validates
// currency ∈ CURRENCIES, taxRate 0–30, name 2–60, address ≤ 120, phone ≤ 30.
export const PATCH = withAuth({ permission: "settings:write", requireTenant: true }, async (req, ctx) => {
  try {
    const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
    if (!tenant) return jsonError("Café workspace not found.", 404);

    const body = (await req.json().catch(() => null)) as {
      name?: string;
      address?: string | null;
      phone?: string | null;
      currency?: string;
      taxRate?: number;
      autoPrintOnOrder?: boolean;
      autoPrintOnSettle?: boolean;
      idleTableAlertMin?: number;
      wasteAlertCost?: number;
      enableNewOrderAlerts?: boolean;
    } | null;

    const data: Record<string, unknown> = {};

    if (body?.name !== undefined) {
      const name = String(body.name).trim();
      if (name.length < 2 || name.length > 60) {
        return jsonError("Café name must be between 2 and 60 characters.", 400);
      }
      data.name = name;
    }
    if (body?.address !== undefined) {
      if (body.address !== null && typeof body.address !== "string") {
        return jsonError("Invalid address.", 400);
      }
      const address = body.address ? body.address.trim() || null : null;
      if (address && address.length > 120) {
        return jsonError("Address must be at most 120 characters.", 400);
      }
      data.address = address;
    }
    if (body?.phone !== undefined) {
      if (body.phone !== null && typeof body.phone !== "string") {
        return jsonError("Invalid phone.", 400);
      }
      const phone = body.phone ? body.phone.trim() || null : null;
      if (phone && phone.length > 30) {
        return jsonError("Phone must be at most 30 characters.", 400);
      }
      data.phone = phone;
    }
    if (body?.currency !== undefined) {
      const currency = String(body.currency).trim().toUpperCase();
      if (!(CURRENCIES as readonly string[]).includes(currency)) {
        return jsonError("Unsupported currency.", 400);
      }
      data.currency = currency;
    }
    if (body?.taxRate !== undefined) {
      const taxRate = Number(body.taxRate);
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 30) {
        return jsonError("Tax rate must be between 0 and 30 percent.", 400);
      }
      data.taxRate = Math.round(taxRate * 100) / 100;
    }
    if (typeof body?.autoPrintOnOrder === "boolean") data.autoPrintOnOrder = body.autoPrintOnOrder;
    if (typeof body?.autoPrintOnSettle === "boolean") data.autoPrintOnSettle = body.autoPrintOnSettle;
    if (typeof body?.enableNewOrderAlerts === "boolean") {
      data.enableNewOrderAlerts = body.enableNewOrderAlerts;
    }

    // Phase 6 — notification alert thresholds.
    if (body?.idleTableAlertMin !== undefined) {
      const idleTableAlertMin = Number(body.idleTableAlertMin);
      if (!Number.isInteger(idleTableAlertMin) || idleTableAlertMin < 0 || idleTableAlertMin > 240) {
        return jsonError("The idle-table alert threshold must be between 0 and 240 minutes.", 400);
      }
      data.idleTableAlertMin = idleTableAlertMin;
    }
    if (body?.wasteAlertCost !== undefined) {
      const wasteAlertCost = Number(body.wasteAlertCost);
      if (!Number.isFinite(wasteAlertCost) || wasteAlertCost < 0 || wasteAlertCost > 100_000) {
        return jsonError("The high-waste alert threshold must be between 0 and 100000.", 400);
      }
      data.wasteAlertCost = Math.round(wasteAlertCost * 100) / 100;
    }

    if (Object.keys(data).length === 0) {
      return jsonError("Nothing to update.", 400);
    }

    const updated = await db.tenant.update({ where: { id: ctx.tenantId }, data });
    return NextResponse.json({ settings: toSettingsDTO(updated) });
  } catch (err) {
    console.error("[tenant/settings PATCH] failed", err);
    return jsonError("Failed to update settings.", 500);
  }
});