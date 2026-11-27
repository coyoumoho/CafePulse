# Task 9a — Phase 2 Backend APIs (COMPLETE)

**Task ID:** 9a · **Agent:** backend-api · **Status:** DONE — all endpoints implemented, curl-verified, lint clean.

## Files created

| File | Purpose |
|---|---|
| `src/lib/realtime.ts` | `broadcast(room, event, data)` → POST `:3032/broadcast` with `x-internal-key`; fire-and-forget (never throws) |
| `src/lib/use-realtime.ts` | `"use client"` hook `useRealtime(tenantId, handlers)` → `{ connected }`; `io("/?XTransformPort=3031", ...)`; re-joins room on every (re)connect |
| `src/lib/receipt.ts` | `buildReceiptHtml(content, lang)`, `printHtml(html)`, `buildQrSheetHtml(tables, cafeName, lang)`, plus `localizedName(item, lang)` helper |
| `src/lib/dto.ts` | Shared mappers: `toOrderDTO`, `toMenuItemDTO`, `toInvoiceDTO`, `toInvoiceDetailDTO`, `parseOrderItems`, `parseReceiptContent`, `round2` |
| `src/lib/menu.ts` | `validateMenuFields(body, requireCore)` — shared POST/PATCH validation for menu items |
| `src/lib/tables.ts` | `originOf(req)` (x-forwarded-host/proto aware), `newQrToken()`, `toTableDTO(table, origin)` (QRCode.toDataURL margin 1, width 512) |
| `src/app/api/tenant/categories/route.ts` + `[id]` | GET/POST + PATCH/DELETE (409 while items reference) |
| `src/app/api/tenant/tables/route.ts` + `[id]` | GET (qrDataUrl+menuUrl) / POST (409 dup number) / PATCH (incl. regenerateToken) / DELETE (409 active orders) |
| `src/app/api/tenant/kitchen/orders/route.ts` + `[id]` | GET active oldest-first / PATCH PREPARING\|READY\|COMPLETED + broadcast |
| `src/app/api/tenant/invoices/route.ts` + `[id]` | GET list / GET detail (parsed contentJson) / PATCH `{printed:true}` → printedAt |
| `src/app/api/tenant/settings/route.ts` | GET/PATCH TenantSettingsDTO (PATCH = settings:write → OWNER only) |
| `src/app/api/uploads/route.ts` | POST FormData → `public/uploads/<hex>.<ext>`; png/jpg/jpeg/webp/gif ≤4MB; self-wrapped withAuth (menu:write + requireTenant) |
| `src/app/api/public/menu/[qrToken]/route.ts` | PublicMenuResponse; 404 unknown/inactive, 410 suspended |
| `src/app/api/public/orders/route.ts` | POST full validation, DB prices, tx (order+invoice+stock), rate limit 8/60s → 429, broadcast `order:new` |
| `src/app/api/public/orders/[id]/route.ts` | GET customer order polling; 404 unknown |

## Files modified

- `src/app/api/tenant/menu/route.ts` — FULL REWRITE (old file ordered by removed `category` column → was broken). GET: sorted (category.sortOrder, item.sortOrder, name) via JS sort, includes categoryName. POST: full trilingual payload.
- `src/app/api/tenant/menu/[id]/route.ts` — extended to all Phase 2 fields (PATCH supports price-only fast path); DELETE unchanged shape.
- `src/app/api/tenant/orders/route.ts` — REWRITE: OrderDTO[] newest first, `?status=`, `?active=1` (invalid status → 400), limit 100, includes table+invoice.
- `src/app/api/tenant/orders/[id]/route.ts` — PATCH `{status}` transitions OR `{action:"settle"}` → COMPLETED+PAID+paidAt+invoice PAID (idempotent if already paid); both branches broadcast `order:updated`; settle additionally checked against `can(role,"orders:settle")`.
- `src/app/api/tenant/overview/route.ts` — **justified deviation**: replaced import of removed `OrderItem` type (compile-level break left by Phase 2 types migration) with `OrderItemSnapshot` + shared `toOrderDTO`; recent orders now include table/invoice/payment fields.
- `src/app/api/admin/tenants/[id]/route.ts` — same minimal fix (broken `OrderItem` import → shared mapper).

## Curl verification (all confirmed)

Login owner `maya@brewhouse.demo` → 200. Then:
- `GET /api/tenant/menu` → **200** (16 items, nameAr/nameFr/imageUrl/categoryName/trackStock present, category-ordered)
- `POST /api/tenant/menu` → **201** (trilingual + trackStock); PATCH price-only → **200**; bad price → **400**; `{}` → **400**; DELETE → **200**
- `GET /api/tenant/categories` → **200** (5, ordered, itemCount); POST → **201** (sortOrder auto=max+1); PATCH → **200**; DELETE non-empty → **409**; DELETE empty → **200**
- `GET /api/tenant/tables` → **200** (8, qrDataUrl `data:image/png;base64,...`, menuUrl `${origin}/#/menu/${qrToken}`); POST dup → **409**; POST new → **201** (token 18-hex); PATCH regenerateToken → **200** (new token+QR); DELETE free → **200**; DELETE with active order → **409**
- `GET /api/tenant/orders?active=1` → **200** (3 live: 1025 PENDING t3 / 1026 PREPARING t5 / 1027 READY t7, tableNumber+invoiceNumber present); `?status=COMPLETED` → 24; `?status=BOGUS` → **400**
- `GET /api/tenant/kitchen/orders` → **200** (oldest-first by createdAt); PATCH → **200** + broadcast
- `GET /api/tenant/settings` → **200**; PATCH bad currency/taxRate → **400**; valid → **200**
- `GET /api/tenant/invoices` → **200** (15, orderNumber/tableNumber joined); detail → **200** (content parsed); PATCH printed → **200** (printedAt set, idempotent)
- `POST /api/uploads` (real PNG) → **201** `{url:"/uploads/<hex>.png"}` (file written + statically served 200); bad type → **400**; no auth → **401**
- `GET /api/public/menu/brewhouse-t1` → **200** (tenant+table+5 categories/16 items, tracked items carry stockLeft); unknown token → **404**; suspended café token → **410**
- `POST /api/public/orders` → **201** `{order, invoice}` (order#1028, invoice#16, subtotal 80 + 10% tax = 88, trilingual snapshot, notes kept, stock decremented 3→1); qty 21 → **400**; bogus item → **400**; sold-out (qty 5 > stock 3) → **409** `{soldOut:[...]}`; 9th request/60s → **429**
- `GET /api/public/orders/<id>` → **200**; unknown → **404**
- Settle: PATCH orders/[id] `{action:"settle"}` → **200** (COMPLETED+PAID, invoice → PAID)
- RBAC: no cookies `/api/tenant/tables` → **401**; owner `/api/admin/stats` → **403**; STAFF `POST /api/tenant/menu` → **403**; STAFF `GET /api/tenant/kitchen/orders` → **200**; STAFF `PATCH /api/tenant/settings` → **403**
- Realtime end-to-end: socket.io client joined `tenant:<id>` on :3031 received `order:updated` fired by an API PATCH ✓ (internal API key verified; no-key → 401)

## Lint / dev.log / tsc

- `bun run lint` → **clean, exit 0** (two initial errors in use-realtime.ts — ref-write-during-render and setState-in-effect — fixed by ref-update effect + derived `Boolean(tenantId) && connected`).
- `dev.log` → no compile/runtime errors from my changes; only expected 4xx test responses.
- `bunx tsc --noEmit` → **all my files type-clean**. Remaining 15 errors are PRE-EXISTING in untouched files: `examples/websocket/server.ts`, `skills/image-edit/scripts/*.ts`, `src/app/api/tenant/staff/[id]/route.ts` (handler can return undefined), `src/components/dashboard/menu-manager.tsx` (uses removed `category` field — Task 9b rewrites it), `src/lib/rbac.ts` (duplicate NextResponse import quirk).

## Deviations from SPEC

1. **Fixed broken imports in `overview` + `admin/tenants/[id]` routes** (outside listed scope): both imported the removed `OrderItem` type — a type-level break left by the Phase 2 types migration; now use `OrderItemSnapshot`/shared `toOrderDTO`. Runtime behavior unchanged, DTOs now complete.
2. **Shared helper libs** (`dto.ts`, `menu.ts`, `tables.ts`) instead of copy-pasted mappers across 8+ routes — guarantees the "same OrderDTO shape" requirement between orders/kitchen/public endpoints.
3. `buildQrSheetHtml` cell type accepts optional `menuUrl` (SPEC wants the URL printed in each cell but the given param shape lacked it — TableDTO objects from `/api/tenant/tables` can be passed straight through and include it).
4. Settings GET/PATCH returns `{ settings: TenantSettingsDTO }` (keyed, consistent with `{ item }`, `{ order }`, `{ table }`...); public menu returns the bare `PublicMenuResponse`.
5. Public menu includes only `available: true` items (SPEC wording); tracked items keep `stockLeft` so the customer UI can badge `stockLeft === 0` as sold out — matches the 9c view spec.
6. Demo data kept pristine: phone/brownie-stock restored via API, temp table/category/upload deleted; 2 test orders (1028, 1029) remain as legitimate COMPLETED/PAID history from the mandated verification flow. Active orders back to exactly 3.

## FOR FRONTEND TASKS 9b/9c — exact contracts

### `useRealtime` (src/lib/use-realtime.ts)
```ts
import { useRealtime } from "@/lib/use-realtime";
const { connected } = useRealtime(tenant?.id ?? null, {
  onOrderNew?: (p: { order: OrderDTO; autoPrint: boolean }) => void,
  onOrderUpdated?: (p: { order: OrderDTO }) => void,
});
// connected: boolean (true only while socket joined the tenant room)
// handlers may be inline lambdas; socket persists across renders; 30s poll fallback still required
```

### `receipt.ts`
```ts
buildReceiptHtml(content: ReceiptContent, lang: "ar"|"en"|"fr"): string
printHtml(html: string): void            // hidden iframe, SSR-guarded, auto-remove 60s
buildQrSheetHtml(tables: { number: number; label: string | null; qrDataUrl: string; menuUrl?: string | null }[], cafeName: string, lang: "ar"|"en"|"fr"): string
localizedName(item: { name: string; nameAr?: string | null; nameFr?: string | null }, lang): string
```
Auto-print: `order:new` with `autoPrint === true` → fetch `/api/tenant/invoices/{order.invoiceId}` → `res.invoice.content` (ReceiptContent) → `printHtml(buildReceiptHtml(content, lang))`.

### Response shapes (all via `apiGet/apiPost/apiPatch/apiDelete` from `@/lib/api`)
- `GET /api/tenant/categories` → `{ categories: CategoryDTO[] }` (sortOrder asc) · POST → 201 `{ category }` (body `{name, nameAr?, nameFr?, sortOrder?}`) · PATCH `[id]` `{category}` · DELETE `[id]` → `{ok:true}` | 409
- `GET /api/tenant/menu` → `{ items: MenuItemDTO[] }` (category groups in order; uncategorized first) · POST → 201 `{ item }` · PATCH `[id]` → `{ item }` (price-only OK) · DELETE `[id]` → `{ok:true}`
- `GET /api/tenant/tables` → `{ tables: TableDTO[] }` (number asc; `qrDataUrl` PNG data-URL + `menuUrl`) · POST → 201 `{ table }` (409 dup) · PATCH `[id]` `{ table }` (body `{label?, seats?, isActive?, regenerateToken?}`) · DELETE → `{ok:true}` | 409
- `GET /api/tenant/orders?status=&active=1` → `{ orders: OrderDTO[] }` (newest first, ≤100) · PATCH `[id]` body `{status}` or `{action:"settle"}` → `{ order }` (both broadcast `order:updated`)
- `GET /api/tenant/kitchen/orders` → `{ orders: OrderDTO[] }` (active, OLDEST first) · PATCH `[id]` `{status:"PREPARING"|"READY"|"COMPLETED"}` → `{ order }`
- `GET /api/tenant/invoices` → `{ invoices: InvoiceDTO[] }` (newest first, ≤100) · GET `[id]` → `{ invoice: InvoiceDetailDTO }` (`.content` = ReceiptContent) · PATCH `[id]` `{printed:true}` → `{ invoice }`
- `GET /api/tenant/settings` → `{ settings: TenantSettingsDTO }` · PATCH (OWNER) → `{ settings }`
- `POST /api/uploads` — use **plain `fetch`** with FormData field `file` (NOT apiPost) → 201 `{ url }`
- Public (no auth, plain fetch): `GET /api/public/menu/<qrToken>` → bare `PublicMenuResponse` (404/410) · `POST /api/public/orders` body `PlaceOrderPayload` → 201 `{ order, invoice }` (400/404/409/429 errors have `{error}`; 409 also `soldOut: string[]`) · `GET /api/public/orders/<id>` → `{ order: OrderDTO }`
- Error bodies: `{ error: string }` (+`code` for auth errors). Status badges: `order.status` ∈ ORDER_STATUSES; payment `order.paymentStatus`.
