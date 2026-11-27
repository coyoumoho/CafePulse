# Task 9b — Admin Dashboard Frontend, Phase 2 Features (COMPLETE)

**Task ID:** 9b · **Agent:** admin-dashboard-frontend · **Status:** DONE — all views built, lint clean (exit 0), tsc clean for all touched files, dev.log clean, `GET /` → 200.

## Files created

| File | Purpose |
|---|---|
| `src/components/dashboard/tables-manager.tsx` | Responsive table card grid (big number, label, seats, active/inactive badge, QR thumbnail from `qrDataUrl`). Add dialog (number auto-suggest max+1, label, seats), edit dialog (label/seats/isActive/regenerateToken with amber warning), delete confirm (409 → localized "active orders" message), QR dialog (large QR, menuUrl + copy button, Download PNG anchor, 80mm QR-ticket via `printHtml`), toolbar "Print all QR codes" (re-fetches fresh tables → `buildQrSheetHtml` → `printHtml`). Mutations gated by `can(role,"tables:write")`. |
| `src/components/dashboard/invoices-view.tsx` | Invoice table (number, order #, table badge/ takeaway, `formatMoney(total, invoice.currency, lang)`, PaymentBadge, created date, printed dot + label), receipt preview Dialog (iframe `srcDoc` in scrollable white container) + print button → `printHtml` then `PATCH {printed:true}` + toast. Print gated by `can(role,"invoices:print")`; preview available to `invoices:read`. |
| `src/components/dashboard/settings-view.tsx` | Card form: café profile (name/address/phone), currency `Select` (CURRENCIES), taxRate 0–30, autoPrintOnOrder + autoPrintOnSettle Switches with hints. OWNER-only editing (inputs disabled otherwise + localized note Alert); PATCH + success toast. Includes "demo table QR" card: fetches `/api/tenant/tables`, renders first table's `menuUrl` as anchor (`settings.demoQrOpen`). Editable draft is keyed to the loaded settings object (no setState-in-effect). |

## Files modified

| File | Change |
|---|---|
| `src/components/dashboard/menu-manager.tsx` | **FULL REWRITE.** Section A categories: compact chip list with itemCount badge, up/down reorder (swap `sortOrder` via two PATCHes, optimistic + resync on failure), add/edit Dialog with 3 inputs (عربي/EN/FR), delete confirm (409 → `menu.deleteCategoryInUse`, also pre-warned in the dialog when itemCount > 0). Section B items: search + category Select filter, image thumb with broken-image fallback, localized name (pick) + EN secondary, category chip (localized via categories lookup), **inline price Input** (save on blur/Enter, optimistic PATCH + toast, revert on failure, invalid → `menu.priceInvalid`), availability Switch, stock badge when trackStock (amber low-stock ≤ lowStockAt, red sold-out at 0), edit gated `menu:write`, delete gated `menu:delete` (read-only users see no edit controls). Item dialog: Tabs ar (default)/EN/FR each name+description (dir-aware inputs), category Select + "Uncategorized" sentinel, price, image upload (**plain `fetch("/api/uploads", FormData)`** + one silent `refreshSession()` retry on 401) + URL fallback + live preview, available Switch, trackStock Switch revealing stockCount/lowStockAt. Empty-string fields are sent as `""` (server nulls them) so translations/images can be **cleared** in edit mode. |
| `src/components/dashboard/orders-board.tsx` | **FULL REWRITE.** Tabs All/Active/Completed (client-side filter + counts). Rows: order # + table badge (`common.tableN`) / takeaway, items summary (qty × pick(name), notes italic 2nd line), total via `formatMoney(total, currency, lang)` (currency from `/api/tenant/settings` fetched once), PaymentBadge, OrderStatusBadge, `formatRelative`. Actions: advance-status button (PENDING→PREPARING→READY→COMPLETED, gated `orders:status`), "Settle & Print" (gated `orders:settle`, AlertDialog confirm → `PATCH {action:"settle"}` → toast → if `settings.autoPrintOnSettle` fetch invoice detail → `printHtml(buildReceiptHtml(...))`), invoice preview (Dialog, iframe srcDoc, print). LIVE: `useRealtime(tenant?.id, { onOrderNew: fetch, onOrderUpdated: fetch })` + 30s silent poll; emerald pulsing "live" pill in the header when connected. |
| `src/components/dashboard/dashboard-shell.tsx` | Nav entries between Orders and Team: `dashboard/tables` (QrCode), `dashboard/invoices` (ReceiptText), `dashboard/settings` (Settings2, OWNER+MANAGER only). Distinct primary "Kitchen Display" button (ChefHat) above the theme row → `navigate("kitchen")`. Route branches wired for the three new views. |
| `src/components/shared/status-badges.tsx` | Added shared `PaymentBadge` (PAID emerald / UNPAID amber) using new `status.payment.*` keys. |
| `src/app/page.tsx` | **Minimal edit only:** added `"dashboard/tables"`, `"dashboard/invoices"`, `"dashboard/settings"` to `DASHBOARD_VIEWS`. Nothing else touched. |
| `src/lib/i18n/translations.ts` | Appended 206 keys per language (ar/en/fr — parity verified programmatically, 548 keys each): common 8, status.payment 2, nav 3, dash 2, menu 76, tables 38, orders 32, invoices 18, settings 27. |

## Verification

- `bun run lint` → **exit 0, zero problems** (fixed 2 `react-hooks/set-state-in-effect` errors: orders-board initial fetch is now side-effect-free like `useApiData.fetchNow` with a separate `refresh()` for the button spinner; settings-view uses a keyed-draft pattern instead of an effect sync. Removed 4 unused eslint-disable comments).
- `bunx tsc --noEmit` → **all touched files type-clean**; only the PRE-EXISTING errors remain (`src/app/api/tenant/staff/[id]/route.ts`, `src/lib/rbac.ts` — documented by 9a, untouched).
- `dev.log` → no compile/runtime errors; `GET /` → **200**, SSR paints `lang="ar" dir="rtl"`.
- API contracts exercised live with the demo owner cookie (all restored afterwards):
  - `GET /api/tenant/{tables,settings,categories,menu,invoices,invoices/[id],orders?active=1}` — shapes match the coded types exactly.
  - Category reorder (the exact two-PATCH swap `moveCategory` performs) → 200 + order flipped, then restored.
  - `PATCH /api/tenant/menu/[id]` with `{"nameFr":""}` / `{"imageUrl":""}` → null (clearing works), then restored.

## Deviations / notes

1. **Receipt payment-status stamp:** the invoice `contentJson` snapshot keeps the order-time status (UNPAID), but the settle flow only updates the invoice row. Both the orders-board and invoices-view stamp `{ ...invoice.content, status: invoice.status }` before `buildReceiptHtml` so printed/previewed receipts show the authoritative PAID state.
2. **Orders board `onOrderNew` = refetch only** (per task scope). Auto-print on NEW orders belongs to the KDS view (9c) — implementing it here too would double-print when both are open.
3. Read-only (non `menu:write`) users see the price as a plain number (`toFixed(2)`) rather than `formatMoney` — the menu view has no currency context and a wrong currency symbol would be misleading.
4. Item dialog falls back to the Arabic name for the required base `name` when the operator only types Arabic (API requires `name` 2–60).
5. QR thumbnails/cards always render on white — QR codes need dark-on-light to scan.

## FOR TASK 9c

- **Nav/route strings registered:** `dashboard`, `dashboard/menu`, `dashboard/orders`, `dashboard/tables`, `dashboard/invoices`, `dashboard/settings`, `dashboard/team` (all in `DASHBOARD_VIEWS` in `src/app/page.tsx` + branches in `dashboard-shell.tsx`). The "Kitchen Display" button navigates to hash route **`kitchen`** — 9c must add the `kitchen` route branch in `page.tsx` (currently falls back to Overview because `kitchen` is not in `DASHBOARD_VIEWS`). `menu/<token>` routes are still 9c's to add.
- **Shared additions 9c can reuse:** `PaymentBadge` in `src/components/shared/status-badges.tsx`; keys `common.tableN`, `common.takeaway`, `common.print`, `common.edit`, `common.delete`, `common.saving`, `status.payment.*`, `orders.live/liveAria`, `tables.scanHint`, `settings.demoQr*`.
- **Settings demo link:** `settings-view` links to the first table's absolute `menuUrl` (e.g. `${origin}/#/menu/brewhouse-t1`) — once 9c ships the customer view this becomes a live preview.
- **Realtime:** `useRealtime` is imported from `@/lib/use-realtime`; KDS should reuse it and honor `payload.autoPrint` on `order:new` (fetch `/api/tenant/invoices/{order.invoiceId}` → `.invoice.content` — remember to stamp `status: invoice.status` like 9b does).
