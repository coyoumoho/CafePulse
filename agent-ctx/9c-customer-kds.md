# Task 9c — Customer Digital Menu + Kitchen Display System (COMPLETE)

**Task ID:** 9c · **Agent:** customer-kds-frontend · **Status:** DONE — both views built, wired into the SPA router, lint clean (exit 0), tsc clean for all touched files (only pre-existing errors remain), `GET /` → 200, dev.log clean.

## Files created

| File | Purpose |
|---|---|
| `src/components/customer/customer-menu-view.tsx` | Isolated guest interface for hash route `menu/<qrToken>` (QR scan target). Zero staff/admin controls. Skeleton loading; localized error states (404 → "Table not found", 410 → "Café temporarily unavailable", network); header with café name + `common.tableN` badge + seats + address/phone + LanguageSwitcher/ThemeToggle; sticky category chips (localized via `pick`, IntersectionObserver scroll-spy, click scroll-into-view, active chip auto-centers); item cards (aspect-video image / gradient+UtensilsCrossed placeholder, localized name + secondary EN name when lang≠en, 2-line-clamp localized description, `formatMoney(price, tenant.currency, lang)`, sold-out overlay when `stockLeft === 0`, unavailable overlay when `!available`, "Only N left" amber hint, Add button → − qty + stepper capped at stockLeft/20); floating rounded cart pill (count badge + live total, safe-area aware); end-side Sheet cart (localized line items, per-item notes input ≤200, qty steppers, remove, subtotal + tax(taxRate%) + total, Place order with loading); cart persisted to `cp_cart_<token>` and re-validated on load (unknown ids dropped, qty clamped to stock, sold-out lines removed); POST /api/public/orders → success screen (animated check, big order number, 4-step status tracker PENDING→PREPARING→READY→COMPLETED with done/current/pending styles, order total, "Start new order"), polls `GET /api/public/orders/<id>` every 8s while active (stops on COMPLETED/CANCELLED); 409 sold-out toast lists item names, 429 friendly rate-limit toast; minimal "Powered by CafePulse" footer in a sticky-footer layout. |
| `src/components/kitchen/kitchen-display.tsx` | Full-screen realtime KDS for hash route `kitchen`. `KitchenDisplay` branches: auth loading → `FullPageLoader`; signed-out → compact centered login card (email/password + eye toggle, uses `useAuthStore().login`, demo kitchen credentials hint with autofill button, LanguageSwitcher + ThemeToggle, stays on `kitchen` after login); SUPER_ADMIN → access-denied card (back-to-landing); OWNER/MANAGER/STAFF → board. Board header: logo, café name, LIVE pill (emerald pulsing when `useRealtime` connected, amber "15s refresh" otherwise), LanguageSwitcher, ThemeToggle, exit (LogOut, rtl-flipped) → `dashboard`. Three equal columns (amber New / emerald Preparing / primary Ready — warm palette, no blue/sky), tinted headers with count badges, `custom-scrollbar` internal scroll, localized text-only empty states. Order cards: #, live mm:ss elapsed timer (1s tick, amber past 10 min, `dir="ltr"`), BIG localized "Table N" (text-3xl/4xl extrabold for distance glancing), items `qty × pick(name)` with italic amber notes, relative created time, per-column action button (Start preparing → PREPARING, Mark ready → READY, Complete → COMPLETED) with optimistic update + rollback + toast. Data: initial GET + `useRealtime(tenant.id, { onOrderNew, onOrderUpdated })` merge + 15s poll fallback + retry banner. New order: `animate-in zoom-in` + amber ring highlight (10s), 880 Hz 150 ms Web Audio beep (try/catch, user-gesture-safe), toast "New order — Table N"; `autoPrint: true` → fetch `/api/tenant/invoices/<invoiceId>` → `printHtml(buildReceiptHtml({...content, status: invoice.status}, lang))` (status stamped like 9b). |

## Files modified

| File | Change |
|---|---|
| `src/app/page.tsx` | Surgical edits only: (1) imports for the two new components; (2) redirect effect now returns early for `menu/*` and `kitchen` (those views manage their own access — guests and signed-in staff are both legitimate); (3) render branches after the loading gate, BEFORE the super-admin branch: `route.startsWith("menu/")` → `<CustomerMenuView key={token} token={token} />` (absolute priority over every auth/dashboard branch; keyed by token so a different QR starts clean), `route === "kitchen"` → `<KitchenDisplay navigate={navigate} />`. All existing behavior for every other route (login/register redirects, dashboard views, suspended screen, super admin) unchanged. |
| `src/lib/i18n/translations.ts` | Appended 63 keys per language (ar/en/fr — parity verified programmatically, 611 keys each): `customer.*` 37 keys, `kds.*` 26 keys. Reused existing keys elsewhere: `common.tableN`, `common.takeaway`, `common.poweredBy`, `common.email/password/signIn/tryAgain`, `common.showPassword/hidePassword`, `status.order.*` (tracker + toasts), `auth.signingIn/emailPlaceholder/passwordLoginPlaceholder/errorFallback`, `orders.statusToast`. |

## Key counts per language

- **ar / en / fr: 611 keys each** (548 before + 63 new; diff ar↔en and ar↔fr = empty).
- New: `customer.*` = 37, `kds.*` = 26.

## Verification

- `bun run lint` → **exit 0, zero problems** (one `react-hooks/set-state-in-effect` in kitchen-display was fixed by restructuring the initial fetch into an async IIFE with a cancelled flag — the interval poll + retry button still share the `fetchOrders` callback).
- `bunx tsc --noEmit` → **all touched files type-clean**; only the two PRE-EXISTING errors remain (`src/app/api/tenant/staff/[id]/route.ts`, `src/lib/rbac.ts` — documented by 9a, untouched).
- `curl localhost:3000/` → **200**; `/super-admin` → 200; `GET /api/public/menu/brewhouse-t1` → 200 (tenant MAD/10% + 5 categories + items with stockLeft); unknown token → 404.
- **End-to-end flow exercised live with curl + a socket.io listener** (demo data restored afterwards):
  1. Guest order placed via `POST /api/public/orders` (`brewhouse-t8`, notes kept) → 201 `{ order, invoice }` (order #1030/1031, table 8, PENDING).
  2. Socket listener joined `tenant:<id>` on :3031 → received **`order:new` with `{ order, autoPrint: true }`** — exactly the payload my KDS `onOrderNew` handles (highlight + beep + toast + auto-print via invoiceId).
  3. `GET /api/public/orders/<id>` → `{ order }` — the customer tracker polling shape.
  4. Kitchen staff login → `GET /api/tenant/kitchen/orders` → 200 oldest-first with tableNumber; `PATCH /api/tenant/kitchen/orders/<id> {status:"PREPARING"}` → 200 (the exact "Start preparing" button action).
  5. Cleanup: both test orders settled as owner → COMPLETED/PAID (legitimate history, 9a convention). Kitchen board back to exactly the 3 documented live orders (PENDING t3 / PREPARING t5 / READY t7).
- `tail dev.log` → no compile/runtime errors; only expected 2xx request logs from the verification flow.

## Deviations / notes

1. **Kitchen login is a compact inline card**, not the full `AuthScreen` (task allowed either; AuthScreen drags in register switch + admin-portal links which are wrong for a kitchen wall screen). Reuses `useAuthStore().login`, the shared demo constants from `src/lib/demo.ts`, and `auth.*`/`common.*` keys.
2. **`menu/` render branch sits after the bootstrap loading gate** (not before): the derived-render model means there is no flash and no redirect either way; this keeps the first paint consistent for every route.
3. **KDS success toast reuses `orders.statusToast`** ("Order #N marked X") instead of a new key — identical semantics, keeps dictionaries lean.
4. **Cart restore validates against live stock**, not just existence: lines for items that sold out since the last visit are dropped, quantities clamped to `stockLeft` (and to the API max of 20/line) — prevents guaranteed-409 carts.
5. Tracker connector uses logical `end-1/2 w-full` positioning — verified it mirrors correctly in RTL.
6. KDS columns stack on mobile (1-col) and go 3-up from `lg` with `h-screen` + internal scroll — wall-mounted tablets/desktop are the primary form factor, phones still fully usable.
7. Rate-limit demo note: the customer POST rate limit (8/60s per token) is per QR token, so demos on different tables never block each other.

## Customer order flow, end-to-end as built

1. **QR**: guest scans the code printed from Tables & QR (`/#/menu/brewhouse-t1`). `page.tsx` renders `CustomerMenuView` with absolute priority — no login, no session UI, even for signed-in staff.
2. **Menu**: trilingual menu loads from the public endpoint (no auth); the guest browses categories via sticky chips, sees localized names/descriptions/prices in the tenant currency, sold-out/stock states live from the DB.
3. **Cart**: Add/stepper builds a cart persisted per-table in localStorage; the floating pill shows count + total incl. tax; notes can be attached per line.
4. **Order**: "Place order" POSTs to the public endpoint — prices are always taken server-side from the DB, stock is validated (409 lists sold-out items), sequential orderNumber + UNPAID invoice snapshot are created, stock decremented, and `order:new { order, autoPrint }` is broadcast to the tenant's socket room.
5. **KDS**: the kitchen board (guarded by staff login) receives the event instantly — card pulses in with an amber ring, soft beep, toast "New order — Table N"; if the tenant enabled auto-print-on-order the 80mm receipt prints immediately. 15s polling and optimistic status buttons (New → Preparing → Ready → Complete) keep the board moving; every status change broadcasts `order:updated` back.
6. **Customer tracker**: the guest's success screen polls their order every 8s and advances the 4-step tracker until COMPLETED.
7. **Invoice**: the owner settles from the Orders board ("Settle & Print") → order COMPLETED + PAID, invoice marked PAID, and (per tenant setting) a PAID receipt auto-prints; the invoice archive in the dashboard keeps the full history.
