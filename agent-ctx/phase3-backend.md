# Phase 3 — Task 2-a BACKEND (analytics, reports, margins, inventory) — Completion Report

Task ID: 2-a. Companion frontend task: 2-b (dashboard views). All endpoints below are live
on the running dev server (port 3000) and verified with curl on 2026-11-27.

## Files created

| # | File | Purpose |
|---|------|---------|
| 1 | `src/lib/analytics.ts` | Shared server-side helpers: `resolveRange`, `taxPortionOf`, `buildSalesMatcher` (snapshot→menu-item matcher + `costPerServing`), `orderLines`, `topItemsFromOrders`, `categoryRevenueFromOrders`, `paymentTotalsFromOrders`, `listDays`, `buildFinancialReport` (shared by report + CSV export). |
| 2 | `src/app/api/tenant/analytics/overview/route.ts` | GET, `analytics:read` + requireTenant → `AnalyticsOverview`. |
| 3 | `src/app/api/tenant/analytics/report/route.ts` | GET, `analytics:read` → `FinancialReport`. |
| 4 | `src/app/api/tenant/analytics/report/export/route.ts` | GET, `reports:export` → CSV download (daily / items / payments). |
| 5 | `src/app/api/tenant/analytics/margins/route.ts` | GET, `analytics:read` → `MarginsInsight`. |
| 6 | `src/app/api/tenant/inventory/ingredients/route.ts` | GET (`inventory:read`) list + POST (`inventory:write`) create ingredient. |
| 7 | `src/app/api/tenant/inventory/ingredients/[id]/route.ts` | PATCH / DELETE (`inventory:write`), tenant-owned 404 guard. |
| 8 | `src/app/api/tenant/inventory/restock/route.ts` | POST: increment + RESTOCK movement in one transaction. |
| 9 | `src/app/api/tenant/inventory/adjust/route.ts` | POST: absolute set + ADJUSTMENT movement (delta = new − previous). |
| 10 | `src/app/api/tenant/inventory/movements/route.ts` | GET: ledger newest-first, `?limit=1..200` (default 50). |
| 11 | `src/app/api/tenant/inventory/recipes/route.ts` | GET: RecipeDTO for every menu item, category-sorted. |
| 12 | `src/app/api/tenant/inventory/recipes/[itemId]/route.ts` | PUT: replace recipe lines + optional unitCost, transactional. |

## Files edited

| # | File | Change |
|---|------|--------|
| 13 | `src/app/api/public/orders/route.ts` | (a) snapshot lines now carry `menuItemId`; (b) ingredient auto-deduction: recipe burn map computed pre-transaction, then inside the same tx `ingredient.update(decrement)` + `stockMovement.create(reason ORDER, refOrderId, note "Order #N", actorName customerName)`. Negative stock allowed (soft tracker). All existing behavior preserved (rate limit, validation, item stock checks, invoice, broadcast). |
| 14 | `src/app/api/tenant/orders/[id]/route.ts` | settle branch: optional `paymentMethod` validated against PAYMENT_METHODS (400 "Invalid payment method."), defaults `"CASH"`, persisted in the same `order.update`. |

## Security model implemented

- Every new route: `withAuth({ permission, requireTenant: true })`.
- Analytics/report/margins: `analytics:read` (OWNER+MANAGER). CSV export: `reports:export`.
- Inventory: `inventory:read` for GETs, `inventory:write` for mutations.
- Every query filters by `ctx.tenantId`; by-id loads (ingredient, menu item, order) verify
  `tenantId === ctx.tenantId` and return 404 otherwise (no cross-tenant existence leak).

## Verification evidence (compact)

Type check: `bunx tsc --noEmit` → zero errors from my files. Remaining errors are
pre-existing and untouched: `staff/[id]/route.ts`, `src/lib/rbac.ts` (duplicate
NextResponse import — identical at git HEAD), `examples/`, `skills/`.
Lint: `bun run lint` → clean. dev.log: no 500s / no runtime errors after full test pass.

Live tests (owner cookies, maya@brewhouse.demo):

- `GET /api/tenant/analytics/overview?from=2026-11-21&to=2026-11-27` → 200; kpis
  gross 2301.20 / tax 209.20 / net 2092.00 / orders 33 / avg 69.73 / active 4 / cogs 600.48 /
  netProfit 1491.52 / lowStock 2; 7 DayPoints, 24 hourly points, topItems[0]=Espresso(17),
  categoryRevenue Coffee 808 MAD, paymentTotals CASH/CARD/MOBILE all present.
- Range validation: invalid date / from>to / span>366 / impossible 2026-02-30 / datetime
  garbage → 400 "Invalid date range."; exactly 366 days → 200; future `to` clamps to today
  (`to=2026-12-15` → to 2026-11-27); no params → default 2026-11-21..2026-11-27.
- `GET /api/tenant/analytics/report?from=…&to=…` → 200; tenant block (MAD, taxRate 10),
  summary paid 29 / unpaid 4 / cancelled 0 / invoiceCount 17 / invoiceTotal 1172.60,
  7 daily rows, top-20 items (Club Sandwich 294 first), categories match overview.
- `GET /api/tenant/analytics/report/export?type=daily|items|payments` → 200 with
  `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment;
  filename="cafepulse-daily-2026-11-21_2026-11-27.csv"`, UTF-8 BOM, 2-decimal money.
  Missing/invalid type → 400.
- `GET /api/tenant/analytics/margins` → 200; Espresso cost 2.70 (18g × 0.15) / margin
  13.30 / marginPct 83.13 / profit 226.10; summary totalRevenue 2092 / totalCost 600.48 /
  totalProfit 1491.52 / avgMarginPct 71.30 / loss 0 / unconfigured 0; 16 items sorted by
  profit desc; 5 category rows with itemCount.
- `GET /api/tenant/inventory/ingredients` → 200; 20 rows sorted by name, isLow on
  Banana(22≤25) + Orange(36≤40), usedInCount (Espresso Beans 5, Milk 4).
- POST ingredient → 201 (Test Spice, then deleted); name/unit/unitCost/stockQty/lowStockAt
  violations each → 400 with expected messages.
- PATCH ingredient → 200; empty body → 400; unknown id → 404. DELETE → 200 `{ok:true}`.
- POST restock +250 → stock 8500→8750, RESTOCK movement (actor Maya Okafor); qty 0 → 400.
- POST adjust → back to 8500, ADJUSTMENT movement delta −250; newQty −5,000,000 → 400.
- `GET /api/tenant/inventory/movements` → 200 newest-first (limit validation 0/999 → 400).
- `GET /api/tenant/inventory/recipes` → 200; 16 recipes, Cappuccino lines
  [Espresso Beans 18g 2.70, Milk 150ml 3.00], costPerServing 5.70.
- PUT recipe (Cappuccino → 20/160 + unitCost 2.5) → 200 costPerServing 6.20; PUT restored
  to original (18/150, unitCost null). Unknown ingredient / duplicate / qty 0 / unitCost −5 /
  31 lines → 400; unknown menu item → 404; recipe verified intact after failures.
- Customer flow: POST /api/public/orders (brewhouse-t1, 2× Espresso) → 201, snapshot
  includes `menuItemId`, total 35.20; Espresso Beans stock 8500 → 8464 (−2×18g); ORDER
  movement delta −36, note "Order #1034", actorName "Stock Test", refOrderId persisted
  (verified via Prisma); GET /api/tenant/orders shows the snapshot with menuItemId.
- Settle: `{action:"settle", paymentMethod:"CARD"}` → order COMPLETED/PAID/CARD + invoice
  PAID; invalid "PAYPAL" → 400 "Invalid payment method."; settle without method → CASH.
- RBAC matrix (all observed):
  - No cookie → 401 UNAUTHENTICATED (analytics/overview).
  - STAFF kitchen@… → analytics/overview, report, margins, export = 403 INSUFFICIENT_ROLE
    (`requiredRoles:["OWNER","MANAGER"], role:"STAFF"`); inventory/ingredients GET = 200;
    inventory POST / restock = 403.
  - SUPER_ADMIN → analytics + inventory = 403 TENANT_REQUIRED.
  - Suspended tenant owner (kemi@aroma.demo) → 403 TENANT_SUSPENDED.
  - Cross-tenant (Rusty Kettle owner → Brewhouse ids): PATCH/DELETE ingredient, PUT recipe,
    restock all → 404; movements list only returns Rusty Kettle rows.

## Deviations / notes

1. `resolveRange` treats `from` and `to` independently: an absent `from` defaults to
   today−6 and an absent `to` to today (both absent = spec's default last-7-days range).
   Provided-but-invalid values still 400.
2. Recipe PUT: when the `unitCost` key is absent from the body, the stored
   `menuItem.unitCost` is left unchanged; explicit `unitCost: null` clears it (least
   destructive reading of "upsert").
3. Margins `totalRevenue` is pre-tax (Σ qty × snapshot price), per spec — snapshot prices
   are line unit prices, so it equals net revenue, not gross.
4. CSV rows use CRLF + UTF-8 BOM; fields containing commas/quotes/newlines are RFC-4180
   quoted.
5. Data left by the live tests (net effect): two settled customer orders (#1034 CARD,
   #1035 CASH) with their ORDER stock movements, one RESTOCK +250 and one ADJUSTMENT −250
   movement on Espresso Beans (stock back to its pre-test 8500), the test ingredient was
   created then deleted, and Cappuccino's recipe was PUT twice and restored to its
   original 18g/150ml/null state.
6. Pre-existing tsc errors in `src/lib/rbac.ts` (duplicate `NextResponse` import, present
   at git HEAD), `staff/[id]/route.ts`, `examples/`, `skills/` were NOT touched — outside
   this task's file list.
