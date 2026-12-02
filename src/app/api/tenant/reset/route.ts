import { NextRequest, NextResponse } from "next/server";
import type { PrismaPromise } from "@prisma/client";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { seedTenantStarterData } from "@/lib/seed";

// POST /api/tenant/reset — master "Reset Workspace Data" endpoint (OWNER only,
// enforced via settings:write). Two irreversible modes:
//
//   CLEAN_SLATE  — wipes ALL operational data (orders, invoices, table
//                  sessions & carts, stock movements, waste logs, prep
//                  suggestions, surplus specials, forecasts, price-adjustment
//                  logs, notifications) and zeroes inventory levels, while
//                  PRESERVING tenant configuration, users, tables, menu
//                  structure (categories + items + recipes + ingredient
//                  definitions).
//
//   RELOAD_DEMO  — additionally wipes the menu structure, ingredients and
//                  smart-module configuration, then re-initializes the default
//                  starter categories, sample menu items, seed orders,
//                  starter inventory and starter pricing rules — i.e. the
//                  workspace is restored to a freshly-registered demo state.

type ResetMode = "CLEAN_SLATE" | "RELOAD_DEMO";

interface ResetSummary {
  orders: number;
  invoices: number;
  tableSessions: number;
  stockMovements: number;
  wasteLogs: number;
  prepAdjustments: number;
  specialSuggestions: number;
  notifications: number;
  forecasts: number;
  priceLogs: number;
  menuItems: number;
  categories: number;
  ingredients: number;
}

async function wipeOperationalData(tenantId: string): Promise<ResetSummary> {
  const [
    orders,
    tableSessions,
    stockMovements,
    wasteLogs,
    prepAdjustments,
    specialSuggestions,
    notifications,
    demandForecasts,
    priceAdjustmentLogs,
  ] = await Promise.all([
    db.order.count({ where: { tenantId } }),
    db.tableSession.count({ where: { tenantId } }),
    db.stockMovement.count({ where: { tenantId } }),
    db.wasteLog.count({ where: { tenantId } }),
    db.prepAdjustment.count({ where: { tenantId } }),
    db.specialSuggestion.count({ where: { tenantId } }),
    db.notification.count({ where: { tenantId } }),
    db.demandForecast.count({ where: { tenantId } }),
    db.priceAdjustmentLog.count({ where: { tenantId } }),
  ]);

  return {
    orders,
    invoices: orders, // invoices are 1:1 with seeded/settled orders; wiped via cascade
    tableSessions,
    stockMovements,
    wasteLogs,
    prepAdjustments,
    specialSuggestions,
    notifications,
    forecasts: demandForecasts,
    priceLogs: priceAdjustmentLogs,
    menuItems: 0,
    categories: 0,
    ingredients: 0,
  };
}

/** The full destructive wipe for one tenant (operational data for both modes,
 *  plus menu/inventory/smart structure for RELOAD_DEMO) — a SINGLE atomic
 *  transaction so a failure can never leave a half-wiped workspace. */
function destructiveWipe(tenantId: string, mode: ResetMode): PrismaPromise<unknown>[] {
  const ops: PrismaPromise<unknown>[] = [
    // Deletion order respects FK relations:
    //  - orders cascade their invoices
    //  - table sessions cascade their cart lines
    //  - recipe items are removed before menu items / ingredients
    db.notification.deleteMany({ where: { tenantId } }),
    db.specialSuggestion.deleteMany({ where: { tenantId } }),
    db.prepAdjustment.deleteMany({ where: { tenantId } }),
    db.wasteLog.deleteMany({ where: { tenantId } }),
    db.demandForecast.deleteMany({ where: { tenantId } }),
    db.priceAdjustmentLog.deleteMany({ where: { tenantId } }),
    db.stockMovement.deleteMany({ where: { tenantId } }),
    db.order.deleteMany({ where: { tenantId } }), // -> invoices cascade
    db.tableSession.deleteMany({ where: { tenantId } }), // -> cart lines cascade
  ];

  if (mode === "CLEAN_SLATE") {
    // Zero the inventory LEVELS but keep the definitions (ingredients,
    // recipes) and the menu structure. Tracked menu-item counters reset too.
    ops.push(
      db.ingredient.updateMany({ where: { tenantId }, data: { stockQty: 0 } }),
      db.menuItem.updateMany({
        where: { tenantId, trackStock: true },
        data: { stockCount: 0 },
      })
    );
    // Phase 8 — loyalty: keep the program + member accounts, but reset the
    // ledger and balances to zero so SUM(ledger) == balance stays true after
    // the order history is wiped.
    ops.push(
      db.user.updateMany({
        where: { tenantId, role: "CUSTOMER" },
        data: { loyaltyPoints: 0, loyaltyLifetimePoints: 0, visitCount: 0 },
      })
    );
  } else {
    ops.push(
      db.recipeItem.deleteMany({
        where: { OR: [{ menuItem: { tenantId } }, { ingredient: { tenantId } }] },
      }),
      db.pricingRule.deleteMany({ where: { tenantId } }),
      db.calendarEvent.deleteMany({ where: { tenantId } }),
      db.weatherDay.deleteMany({ where: { tenantId } }),
      db.menuItem.deleteMany({ where: { tenantId } }),
      db.category.deleteMany({ where: { tenantId } }),
      db.ingredient.deleteMany({ where: { tenantId } }),
      // Phase 8 — loyalty: the full demo reload wipes the member accounts and
      // the rewards catalog; the loyalty seed re-creates the starter catalog
      // (loyaltySeeded flag below re-arms it).
      db.reward.deleteMany({ where: { tenantId } }),
      db.user.deleteMany({ where: { tenantId, role: "CUSTOMER" } })
    );
  }

  // Phase 8 — the loyalty ledger is always operational data (it pairs with
  // the wiped order history).
  ops.push(db.loyaltyTransaction.deleteMany({ where: { tenantId } }));

  // Permanent marker: this workspace has been reset by its owner — the
  // boot-time self-healing seeders must never re-create demo waste history
  // for it afterwards, or the wipe would silently undo itself on restart.
  ops.push(
    db.tenant.update({
      where: { id: tenantId },
      data: {
        wasteHistorySeeded: true,
        // RELOAD_DEMO re-arms the loyalty seed (starter rewards); CLEAN_SLATE
        // keeps the rewards catalog the owner configured.
        loyaltySeeded: mode === "RELOAD_DEMO" ? false : true,
      },
    })
  );

  return ops;
}

export const POST = withAuth(
  { permission: "settings:write", requireTenant: true },
  async (req: NextRequest, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        mode?: string;
        confirm?: string;
      } | null;

      const mode = body?.mode as ResetMode | undefined;
      if (mode !== "CLEAN_SLATE" && mode !== "RELOAD_DEMO") {
        return jsonError("Unknown reset mode. Use CLEAN_SLATE or RELOAD_DEMO.", 400);
      }
      // Defense in depth behind the client's strict confirmation dialog: the
      // caller must explicitly acknowledge the irreversible wipe.
      if (body?.confirm !== "RESET") {
        return jsonError("Reset not confirmed. The confirmation dialog must be completed first.", 400);
      }

      const tenant = await db.tenant.findUnique({ where: { id: ctx.tenantId } });
      if (!tenant) return jsonError("Café workspace not found.", 404);

      const summary = await wipeOperationalData(ctx.tenantId);

      if (mode === "RELOAD_DEMO") {
        [summary.menuItems, summary.categories, summary.ingredients] = await Promise.all([
          db.menuItem.count({ where: { tenantId: ctx.tenantId } }),
          db.category.count({ where: { tenantId: ctx.tenantId } }),
          db.ingredient.count({ where: { tenantId: ctx.tenantId } }),
        ]);
      }

      // One atomic transaction: either the whole wipe lands or nothing does.
      await db.$transaction(destructiveWipe(ctx.tenantId, mode));

      if (mode === "RELOAD_DEMO") {
        // Restore the starter demo state (categories, sample menu items, seed
        // orders, starter inventory + recipes, starter pricing rule & weather).
        await seedTenantStarterData(ctx.tenantId);
      }

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: mode === "CLEAN_SLATE" ? "WORKSPACE_RESET_CLEAN" : "WORKSPACE_RESET_DEMO",
        targetType: "tenant",
        targetName: tenant.name,
        details: `Workspace reset (${mode}) — ${summary.orders} orders, ${summary.wasteLogs} waste logs, ${
          summary.stockMovements
        } stock movements wiped${mode === "RELOAD_DEMO" ? ", starter demo data re-seeded" : ""}.`,
      });

      return NextResponse.json({ ok: true, mode, summary });
    } catch (err) {
      console.error("[tenant/reset] failed", err);
      return jsonError("Failed to reset the workspace. Please try again.", 500);
    }
  }
);
