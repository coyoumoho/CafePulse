# CafePulse Phase 2 — Engineering SPEC (READ FIRST, FOLLOW STRICTLY)

You are working on **CafePulse**, a multi-tenant café management SaaS built with
**Next.js 16 (App Router, Turbopack) + TypeScript + Tailwind CSS 4 + shadcn/ui + Prisma (SQLite)**.
Phase 1 (JWT auth with HTTP-only cookies + rotating refresh tokens, strict server-side RBAC
via `withAuth()`, Super Admin portal, tenant dashboards) is COMPLETE and RUNNING.

This SPEC covers Phase 2: trilingual i18n (Arabic default + RTL), global theming,
menu & inventory management, QR table system, customer digital menu, Kitchen Display
System (KDS) with realtime updates, and automated thermal invoice printing.

## SANDBOX RULES (CRITICAL — violating these breaks the environment)

1. **The ONLY user-visible Next.js route is `/`** (src/app/page.tsx) plus the pre-existing
   `/super-admin`. Do NOT create any other route directories under src/app. All navigation
   inside `/` uses the **hash router** (`useHashRoute`): `#/login`, `#/dashboard/menu`, etc.
2. **API routes** live under `src/app/api/**` (route handlers). Route handler dynamic params
   in Next 16 are a **Promise**: `{ params }: { params: Promise<{ id: string }> }`.
3. **Dev server is ALREADY RUNNING** on port 3000, managed by `.zscripts/dev.sh`.
   - Do NOT start/stop/restart it. Do NOT run `bun run build`. Do NOT reset the database.
   - Check compile/runtime errors in `/home/z/my-project/dev.log` (read the tail only).
4. **Realtime mini-service is ALREADY RUNNING** (`mini-services/kitchen-service`):
   - socket.io on port **3031** (path `/`), internal HTTP broadcast API on port **3032**.
   - Do NOT modify or restart it. Its log: `.zscripts/mini-service-kitchen-service.log`.
5. Browser websocket connections MUST use exactly: `io("/?XTransformPort=3031", {...})`
   (never `http://localhost:3031`). All other browser fetches use relative paths only.
6. `z-ai-web-dev-sdk` is backend-only; not needed for these tasks.
7. No test files. Run `bun run lint` (from /home/z/my-project) and fix ALL new errors you introduce.
8. Use existing shadcn/ui components in `src/components/ui/*` (they are all installed).
   Lucide icons from `lucide-react`. No new UI libraries.
9. NEVER use indigo/blue as accent colors — the app uses a warm café palette (amber/orange/
   espresso) already defined in `globals.css` via CSS variables (`bg-primary`, etc.).

## EXISTING ARCHITECTURE (do not break)

- **Auth**: `src/lib/auth.ts` — scrypt passwords, JWT access token (15 min, HTTP-only cookie
  `cp_access`), rotating refresh tokens (30 days, cookie `cp_refresh` scoped to `/api/auth`).
- **RBAC**: `src/lib/rbac.ts` — `withAuth({ permission, requireTenant, roles }, handler)`.
  Every protected route MUST be wrapped in it. Permissions matrix: `src/lib/permissions.ts`.
  Roles: `SUPER_ADMIN | OWNER | MANAGER | STAFF`. Edge pre-gate `src/middleware.ts` guards
  `/api/admin/*` and `/api/tenant/*` (matcher — new routes under these prefixes are covered).
- **Client API helper**: `src/lib/api.ts` (`apiGet/apiPost/apiPatch/apiDelete`) with automatic
  silent refresh + retry on 401. Use it for ALL authenticated calls from components.
- **State**: `src/store/auth.ts` (zustand) — `useAuthStore()` gives `{ user, tenant, status }`.
- **DB client**: `import { db } from "@/lib/db"`. Schema in `prisma/schema.prisma` — Phase 2
  models (Category, CafeTable, Invoice, trilingual MenuItem fields, Order.tableId/
  orderType/paymentStatus, Tenant settings) are ALREADY defined and seeded. DO NOT edit the
  schema or seed.
- **SPA shell**: `src/app/page.tsx` renders by hash route. Super admin renders
  `SuperAdminHome` (also served at `/super-admin`).
- **Types**: `src/lib/types.ts` — Phase 2 DTOs are ALL defined there (CategoryDTO,
  MenuItemDTO, TableDTO, OrderDTO with tableNumber/paymentStatus/invoice fields,
  InvoiceDTO, InvoiceDetailDTO, ReceiptContent, PublicMenuResponse, TenantSettingsDTO...).
  USE THESE TYPES; extend only if truly necessary.

## SEEDED DEMO DATA (already in the DB — use for verification)

- **Super Admin**: `Touilebabdelmounim74@gmail.com` / `shwikik74!` (portal: /super-admin)
- **Demo café "Brewhouse Coffee Lab"** (ACTIVE/PRO, currency MAD, taxRate 10):
  - Owner: `maya@brewhouse.demo` / `demo1234!`
  - Manager: `manager@brewhouse-coffee-lab.demo` / `demo1234!`
  - Kitchen staff: `kitchen@brewhouse-coffee-lab.demo` / `demo1234!`
  - 5 trilingual categories, 16 items with photos, 8 tables. **Table QR tokens are fixed:
  `brewhouse-t1` … `brewhouse-t8`** → customer menu URL `/#/menu/brewhouse-t1` must work.
  - 24 historical COMPLETED orders + 3 live orders (PENDING table 3 / PREPARING table 5 /
  READY table 7) + invoices.
- "The Rusty Kettle" (TRIAL, USD), "Aroma & Co." (SUSPENDED, EUR).

## REALTIME CONTRACT (already running — just use it)

- Server-side broadcast helper you will create in `src/lib/realtime.ts`:
  ```ts
  const INTERNAL_URL = process.env.KITCHEN_SERVICE_INTERNAL_URL || "http://localhost:3032";
  const KEY = process.env.INTERNAL_BROADCAST_KEY || "cafepulse-internal-broadcast-9f2c";
  export async function broadcast(room: string, event: string, data: unknown): Promise<void>
  // POST `${INTERNAL_URL}/broadcast` JSON { room, event, data } header "x-internal-key": KEY
  // fire-and-forget with try/catch — never let it fail an API request
  ```
- Browser hook `src/lib/use-realtime.ts` ("use client"): connect
  `io("/?XTransformPort=3031", { transports: ["websocket","polling"], reconnection: true,
  reconnectionDelay: 1000, timeout: 10000 })`, on "connect" emit `join` with
  `{ room: "tenant:" + tenantId }`. Expose subscribe API for events + connection status.
  Clean up on unmount.
- Events broadcast to room `tenant:<tenantId>`:
  - `order:new` → payload `{ order: OrderDTO, autoPrint: boolean }`
  - `order:updated` → payload `{ order: OrderDTO }`
- Clients must ALSO poll as a fallback (e.g., refetch every 30s) since the hub may restart.

## I18N ENGINE (Task 8 builds; Task 9 appends keys)

- **Arabic is the DEFAULT and FALLBACK language.** English + French fully supported.
  First paint (SSR) must be `lang="ar" dir="rtl"`; a stored preference (localStorage key
  `cp_lang`) is applied on mount. Switching language flips `<html lang>` and `dir`
  instantly (LTR for en/fr, RTL for ar).
- `src/lib/i18n/translations.ts`: three flat dictionaries `ar`, `en`, `fr` — identical keys,
  dot-namespaced (`"nav.overview"`, `"menu.addItem"`, `"kds.newOrders"`, ...). Export
  `LANGS`, `DEFAULT_LANG`, `dictionaries`. Interpolation: `t("common.welcome", { name })`
  replaces `{name}`.
- `src/lib/i18n/index.tsx` ("use client"): `I18nProvider` + `useI18n()` returning
  `{ lang, setLang, t, dir, isRTL, locale, pick }`.
  - `pick(obj, "name")` returns the localized field: ar → `obj.nameAr ?? obj.name`,
    fr → `obj.nameFr ?? obj.name`, en → `obj.name` (used for menu items/categories).
  - `locale`: "ar-MA" | "en-US" | "fr-FR" (ar-MA keeps western digits).
- **Shared components**: `src/components/shared/language-switcher.tsx` (DropdownMenu with a
  Globe icon, checkmark on active language, aria-label) and `src/components/shared/theme-toggle.tsx`
  (Sun/Moon button using next-themes; must be mounted-safe — render a placeholder until
  `resolvedTheme` is available to avoid hydration mismatch).
- **Theme**: next-themes `ThemeProvider` already wraps the app in `layout.tsx`
  (`attribute="class" defaultTheme="light"`). Persistence is automatic. Requirement: the
  toggle must be reachable from EVERY view: landing navbar, auth screen, dashboard sidebar,
  super-admin portal, KDS header, customer menu header.
- **RTL rules**: use logical Tailwind utilities only (`ms-*`, `me-*`, `ps-*`, `pe-*`,
  `text-start`, `text-end`, `border-s`, `border-e`, `start-*`, `end-*`). Physical
  left/right classes are BUGS (except inside `rtl:`/`ltr:` variants). Radix Sheet for the
  mobile nav must use `side={isRTL ? "right" : "left"}`.
- **Fonts**: add Google Fonts "Cairo" (Arabic + Latin, weights 400–800) via `<link>` tags in
  the root layout (React 19 hoists them). In `globals.css`:
  `html[lang="ar"] body { font-family: "Cairo", var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif; }`
- **Formatting**: update `src/lib/format.ts` — `formatMoney(value, currency = "USD", lang)`
  uses `Intl.NumberFormat(locale, { style: "currency", currency })` (locale from lang);
  `formatDate/formatTime/formatRelative` accept an optional lang and localize
  (fr: "il y a 5 min", ar: "قبل 5 دقائق", en: "5m ago"). Update all call sites.
- **Zero hardcoded user-facing strings** in any component (brand name "CafePulse" excepted).
  Every string goes through `t()` with keys present in ALL THREE dictionaries. Missing-key
  fallback chain: current lang → en → the key itself.

## PHASE 2 API CONTRACT (Task 9 implements; all tenant routes via withAuth)

Tenant-scoped (prefix `/api/tenant/`, `requireTenant: true` unless noted):

| Route | Method(s) | Permission | Notes |
|---|---|---|---|
| `/api/tenant/categories` | GET, POST | menu:read / menu:write | POST { name, nameAr?, nameFr? } → 201 { category }. GET ordered by sortOrder,name with itemCount. |
| `/api/tenant/categories/[id]` | PATCH, DELETE | menu:write | PATCH { name?, nameAr?, nameFr?, sortOrder? }. DELETE → 409 if items still reference it. |
| `/api/tenant/menu` | GET, POST | menu:read / menu:write | **Rewrite**: GET returns full MenuItemDTO[] ordered by (category.sortOrder, item.sortOrder, name), include category name. POST accepts trilingual fields, categoryId, price, imageUrl, available, trackStock, stockCount, lowStockAt. Validate: name 2–60, price 0.01–10000. |
| `/api/tenant/menu/[id]` | PATCH, DELETE | menu:write / menu:delete | PATCH partial (price-only edits must be fast — used for realtime price adjustments). |
| `/api/tenant/tables` | GET, POST | tables:read / tables:write | GET → TableDTO[] incl. `qrDataUrl` (QRCode.toDataURL of menuUrl, margin 1, width 512) and `menuUrl` = `${origin}/#/menu/${qrToken}` (origin from request headers). POST { number, label?, seats? } → 409 if number exists. qrToken = randomBytes(9).hex. |
| `/api/tenant/tables/[id]` | PATCH, DELETE | tables:write | PATCH { label?, seats?, isActive?, regenerateToken? }. DELETE → 409 if orders in PENDING/PREPARING/READY reference it. |
| `/api/tenant/orders` | GET | orders:read | **Rewrite**: OrderDTO[] (with tableNumber/tableLabel/orderType/paymentStatus/invoiceNumber) newest first, `?status=` and `?active=1` filters, limit 100. |
| `/api/tenant/orders/[id]` | PATCH | orders:status / orders:settle | { status } transitions (validate against ORDER_STATUSES) OR { action: "settle" } → status COMPLETED + paymentStatus PAID + paidAt + invoice.status=PAID. Broadcast `order:updated`. Return { order }. |
| `/api/tenant/kitchen/orders` | GET | kitchen:read | Active orders (PENDING/PREPARING/READY) oldest first — same OrderDTO shape. |
| `/api/tenant/kitchen/orders/[id]` | PATCH | kitchen:update | { status: "PREPARING"|"READY"|"COMPLETED" } → broadcast `order:updated`. |
| `/api/tenant/invoices` | GET | invoices:read | InvoiceDTO[] newest first (limit 100), join order for orderNumber/tableNumber. |
| `/api/tenant/invoices/[id]` | GET, PATCH | invoices:read / invoices:print | GET → InvoiceDetailDTO (content = parsed contentJson). PATCH { printed: true } → set printedAt. |
| `/api/tenant/settings` | GET, PATCH | settings:read / settings:write | GET → TenantSettingsDTO. PATCH (OWNER only) { name?, address?, phone?, currency?, taxRate?, autoPrintOnOrder?, autoPrintOnSettle? } — validate currency ∈ CURRENCIES, taxRate 0–30, name 2–60. |
| `/api/uploads` | POST | menu:write + requireTenant | FormData `file` (png/jpg/jpeg/webp/gif, ≤ 4MB) → save to `public/uploads/<randomBytes(8).hex>.<ext>` via fs/promises (mkdir recursive first) → { url }. NOT under /api/tenant (edge middleware can't parse FormData) — it wraps itself in withAuth. |

Public (prefix `/api/public/`, NO auth — never behind the edge middleware):

| Route | Method | Notes |
|---|---|---|
| `/api/public/menu/[qrToken]` | GET | Table by qrToken (include tenant). 404 unknown/inactive table. 410 + `{ error }` if tenant SUSPENDED. 200 → PublicMenuResponse (see types.ts): tenant public info, table info, categories with items (each item: trilingual names/descs, price, imageUrl, available, stockLeft = trackStock ? max(stockCount,0) : null). |
| `/api/public/orders` | POST | { qrToken, items: [{ menuItemId, quantity, notes? }], customerName? }. Validate: table active; tenant not suspended; 1–20 lines; qty 1–20; items belong to same tenant + available (+ stock if trackStock → 409 sold out); notes ≤ 200; customerName ≤ 40. Prices ALWAYS from DB. Create Order (PENDING, DINE_IN, table, customerName default `Table N`, sequential orderNumber per tenant, itemsJson trilingual snapshot, total = subtotal + tax) + Invoice (UNPAID, sequential number, contentJson ReceiptContent snapshot). Decrement stockCount. In-memory rate limit per qrToken: max 8 orders / 60 s → 429. broadcast(`tenant:<id>`, "order:new", { order, autoPrint: tenant.autoPrintOnOrder }). 201 { order, invoice }. |
| `/api/public/orders/[id]` | GET | Order status polling for the customer tracker. Returns minimal { order } (no tenant internals). 404 if not found. |

**QR generation**: `import QRCode from "qrcode"` (installed). Generate on demand in the
tables GET (never store the image).

## RECEIPTS / THERMAL PRINTING (Task 9)

`src/lib/receipt.ts` ("use client" safe, pure functions):
- `buildReceiptHtml(content: ReceiptContent, lang: Lang): string` — standalone HTML document
  (no external deps): 80 mm thermal format (`width: 302px; max-width: 302px`), `dir` per
  lang, Cairo/system font, café name + address + phone, invoice number + order number +
  table + localized date/time, line items (`qty × localized name ......... price`),
  subtotal / tax (X%) / **total**, status PAID/UNPAID localized, "Thank you" + small
  "Powered by CafePulse" footer. Wrap in `@media print` friendly markup.
- `printHtml(html: string): void` — hidden iframe (`position:fixed; inset:0; width:0;
  height:0; border:0`), `iframe.srcdoc = html`, onload → `contentWindow.focus();
  contentWindow.print()`, remove after 60 s. Guard for SSR.
- `buildQrSheetHtml(tables, cafeName, lang)` — printable A4 sheet: 2-column grid, each cell
  = big QR + "Table N" + café name + the URL — for the "Print all table QRs" feature.
- Auto-print flow: KDS view and Orders board receive `order:new` → if `autoPrint` payload is
  true → `printHtml(buildReceiptHtml(content, lang))` where content is fetched from
  `/api/tenant/invoices/{invoiceId}` (order DTO carries invoiceId). Settle & Print: after
  settle succeeds and tenant.autoPrintOnSettle → print PAID receipt.

## VIEWS (hash routes inside "/")

**Task 8 (i18n retrofit — translate + RTL + theme/lang toggles, NO functional changes):**
- Landing (`src/components/landing/*`): translate everything; update the features grid to
  showcase Phase 2: QR table ordering, live kitchen display, automatic thermal invoices,
  trilingual + RTL (عربي/EN/FR), dark mode, multi-tenant security. Add a prominent hero CTA
  "Try the live demo menu" linking to `#/menu/brewhouse-t1`. Keep the Admin Portal card in
  the footer (translate its label/description, keep the link to `/super-admin`). Add
  LanguageSwitcher + ThemeToggle to the navbar.
- `auth-screen.tsx`: translate; add a demo-credentials hint box
  (Owner `maya@brewhouse.demo` / `demo1234!`, Kitchen `kitchen@brewhouse-coffee-lab.demo` /
  `demo1234!`); lang + theme toggles.
- `dashboard-shell.tsx`: translate nav labels (Overview, Menu, Orders, Team) + sidebar bits.
  Add LanguageSwitcher next to the theme toggle. (Task 9 will add the new nav entries.)
- `overview.tsx`, `staff-manager.tsx`, `suspended-screen.tsx`, `full-page-loader.tsx`,
  `status-badges.tsx`, `stat-card.tsx`: translate + localize dates/money.
- Super admin portal: `super-admin-home.tsx`, `admin-login.tsx`, `admin-shell.tsx`,
  `admin-overview.tsx`, `tenants-table.tsx`, `audit-log-view.tsx` — translate + RTL + add
  ThemeToggle and LanguageSwitcher to `admin-shell`.
- **SKIP** `menu-manager.tsx` and `orders-board.tsx` (Task 9 rewrites them with i18n built in).

**Task 9 (features):**
- `menu-manager.tsx` — full rewrite: category manager (list + add/edit/delete dialogs,
  trilingual names, reorder via sortOrder up/down) + items table (image thumbnail, localized
  name, category chip, **inline price input** with save on blur/Enter (realtime price
  adjustment), availability Switch, stock badge with low-stock warning, edit/delete
  actions). Item dialog: 3-tab language fields (name + description per tab: ar/en/fr with
  ar default tab), category Select, price, image upload (POST /api/uploads with FormData —
  use plain fetch, not apiPost, since it's multipart) + URL fallback + preview, available
  Switch, trackStock Switch + stockCount + lowStockAt. Gate actions with `can(user.role, ...)`
  (menu:write / menu:delete).
- `tables-manager.tsx` (new): responsive grid of table cards (number, label, seats,
  active/inactive badge, QR image from qrDataUrl). Add-table dialog (number auto-suggest =
  max+1, label, seats). Edit dialog (label, seats, isActive, regenerate token with warning).
  QR dialog: large QR, menu URL, "Download PNG" (anchor with download attr), "Print" (QR
  ticket via printHtml). Toolbar: "Add table", "Print all QR codes".
- `orders-board.tsx` — full rewrite: filter Tabs (All / Active / Completed); rows: order #,
  table badge (or takeaway), items summary (qty × localized name), total (tenant currency),
  payment + status badges, relative time. Actions: advance status (can orders:status),
  "Settle & Print" (can orders:settle) with confirm, invoice preview dialog (receipt HTML in
  a scrollable container + print button). Live: socket `order:new`/`order:updated` +
  30 s poll fallback. Auto-print on settle per tenant setting.
- `invoices-view.tsx` (new): table of invoices (number, order #, table, total, PAID/UNPAID
  badge, created, printed dot), preview + print actions (print marks printedAt via PATCH).
- `settings-view.tsx` (new, nav visible to OWNER + MANAGER, form PATCH owner-only): café
  profile (name, address, phone), currency Select (CURRENCIES), taxRate, autoPrintOnOrder +
  autoPrintOnSettle Switches. Show live QR demo link for table 1 if it exists.
- `kitchen-display.tsx` (new, route `kitchen`): if not signed in → render a compact login
  (reuse AuthScreen or a focused form; after login land back on `#/kitchen`). Access check
  client-side via role ∈ {OWNER, MANAGER, STAFF} (API enforces too). Full-screen board:
  header (logo, café name, live connection dot — green when socket connected, amber when
  polling only, LanguageSwitcher, ThemeToggle, exit button → `dashboard`). Three columns:
  New (PENDING) / Preparing (PREPARING) / Ready (READY). Card: order # + **big table
  number**, live elapsed timer (mm:ss, 1 s tick), items (qty × localized name, notes in
  italic), action button (Start → PREPARING, Ready → READY, Done → COMPLETED). New order:
  highlight animation + soft beep (Web Audio API oscillator, no asset file) + toast. If
  `autoPrint` on the event → auto-print receipt. 15 s poll fallback.
- `customer-menu-view.tsx` (new, route `menu/<token>`): completely ISOLATED customer
  interface — zero admin/staff controls, no session UI. Fetch `/api/public/menu/<token>`;
  skeleton loading; friendly error state (invalid QR / café unavailable). Header: café name,
  table badge, LanguageSwitcher + ThemeToggle. Sticky horizontal category chips (localized,
  scroll-into-view on click). Item cards (image with aspect-video, localized name/desc,
  price, unavailable overlay / "sold out" badge when stockLeft === 0). Qty stepper + add.
  Floating cart button (badge + total) → Sheet cart: line items with steppers + per-item
  notes input, subtotal + tax + total, "Place order" → POST /api/public/orders → success
  screen: big order number, status tracker (PENDING → PREPARING → READY → COMPLETED with
  localized labels, poll `/api/public/orders/<id>` every 8 s while active) + "Start new
  order". Cart persists in localStorage `cp_cart_<qrToken>`. Minimal footer
  "Powered by CafePulse". Must render for guests AND signed-in users (route takes priority —
  do NOT redirect to dashboard from `menu/*`).
- `src/app/page.tsx` route map updates: `menu/<token>` → CustomerMenuView (highest priority,
  before auth redirects), `kitchen` → KitchenDisplay, add `dashboard/tables`,
  `dashboard/invoices`, `dashboard/settings` to DASHBOARD_VIEWS; guests hitting dashboard
  views → login as before.
- `dashboard-shell.tsx` (Task 9 second pass): add nav entries — Tables & QR (QrCode icon),
  Invoices (ReceiptText icon), Settings (Settings2 icon, OWNER+MANAGER only), and a
  prominent "Kitchen Display" button (ChefHat icon) that navigates to `kitchen`. Wire the
  new views into the route branches. Translate with new keys.

## TENANT ISOLATION (non-negotiable)

- Every `/api/tenant/*` query filters by `ctx.tenantId`. Public endpoints expose ONLY:
  café public info, table info, menu items, the customer's own order. Kitchen/KDS data is
  tenant-scoped. Socket rooms are `tenant:<tenantId>`.
- The customer view and KDS render ZERO administrative controls.

## DEFINITION OF DONE

1. `bun run lint` passes with no NEW errors (pre-existing warnings acceptable if unrelated).
2. `tail dev.log` shows no runtime/compile errors from your changes.
3. Report: files created/modified, any deviations from this SPEC and why, what you verified.
