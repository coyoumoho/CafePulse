# Phase 5 — Task 2-b FRONTEND Completion Report (Waste Tracking)

CafePulse multi-tenant cafe SaaS — Waste Tracking workspace (`#/dashboard/waste`).
Backend contract: Task 2-a (parallel agent), endpoints under `/api/tenant/waste/*`.

## Files

### NEW
- `src/components/dashboard/waste-view.tsx` (~2100 lines) — the full 4-tab workspace (details below).

### EDITED
- `src/components/dashboard/dashboard-shell.tsx` — `Recycle` icon import, `WasteView` import, nav entry `{ icon: Recycle, label: t("nav.waste"), target: "dashboard/waste" }` gated `can(role, "waste:read")` placed AFTER the Smart entry / BEFORE Menu; render branch `route === "dashboard/waste"` after the Smart branch.
- `src/app/page.tsx` — `"dashboard/waste"` added to `DASHBOARD_VIEWS` (after `dashboard/smart`).
- `src/lib/i18n/translations.ts` — 8 entries appended to `AUDIT_ACTION_KEYS` (WASTE_LOGGED, WASTE_LOG_DELETED, PREP_ANALYSIS_RUN, PREP_SUGGESTION_ACCEPTED→`audit.action.prepAccepted`, PREP_SUGGESTION_DISMISSED→`audit.action.prepDismissed`, SPECIALS_GENERATED, SPECIAL_PUBLISHED, SPECIAL_DISMISSED) + a `// ── Waste Tracking (Phase 5) ──` block at the END of each of the three dicts (ar/en/fr): 144 distinct keys used by the view (nav.waste, inventory.movementWaste, waste.title/subtitle/loadError/tab.*, waste.reason.* 7, waste.source.* 3, waste.shift.* 3, waste.log.* ~50, waste.analytics.* ~30, waste.prep.* ~25, waste.specials.* ~30, audit.action.* 8). All key sets identical across dicts (verified: every key resolves in all three; spot checks + full rg cross-check done).

## The view (waste-view.tsx)

`WasteView` holds all `useApiData` hooks (context, analytics `?days=N`, prep list, specials list) + the header RefreshButton (refreshes all four). Tabs use `forceMount` + `data-[state=inactive]:hidden` so the logging form, scale reading and last-analysis card SURVIVE tab switches (all four lists fetch in parallel on view mount). Sub-components in the same file: `LogWasteTab`, `AnalyticsTab`, `PrepTab` + `PrepCard`, `SpecialsTab` + `SpecialCard`, plus `ReasonBadge`/`SourceBadge`/`TabError`/`ListSkeleton`.

### Tab 1 — Log Waste (default)
- Kind segment control (Menu item / Raw ingredient, aria-pressed, UtensilsCrossed/Carrot icons).
- MENU_ITEM: Select of context items (localized via `pick()`), helper text shows standard serving weight + cost/serving; amber hint when `servingWeightGrams === null` (not weighable → servings-only logging).
- INGREDIENT: Select of ingredients with "In stock: X unit" helper; weight input (g) / volume input (ml) for g+ml units, "Quantity (Unité)"-style labeled qty input for unit-based ones.
- Source / Reason / Shift (Auto default = shift omitted from payload) selects + note input.
- **Kitchen Scale Simulator** (SCALE + weighable item): dark LCD-style readout card (zinc-950 panel, emerald mono digits, aria-live), live "≈ N servings" derived line, buttons **+1 serving / +100 g / Tare / Simulate weighing** (h-11 = 44px touch targets). Simulate ramps the reading to a random plausible weight (1-4 servings × serving weight ± 8% jitter) via `setInterval` 40ms × 30 ticks (~1.2s) with ease-out + settling noise, ends stable. Scale weight feeds `weightGrams`. Non-SCALE sources get plain weight/servings inputs ("enter either — weight is more precise" hint). Selecting a different item tares the scale (in the event handler — no setState-in-effect).
- Submit → POST `/api/tenant/waste`. Success: toast + **instant analysis card** (state-driven, no refetch): item name, measured weight, method badge WEIGHT/SERVINGS, derived servings, per-ingredient loss breakdown table (localized, qty+unit, cost), prominent destructive estimated cost, amber "cost not configured" hint, stock-impact lines (−qty, rose). Validation errors from the API are displayed verbatim in the toast.
- **Recent waste** feed (right column): merged feed = local prepends + analytics `recentLogs`, deduped by id and filtered by local deletes — computed at render time (no re-fetch on log/delete; a refreshed analytics payload re-seeds automatically). Rows: localized name, reason/source/shift badges (color-coded), servings-or-weight, relative time, actor, cost; trash button (AlertDialog confirm) only for `waste:manage`. `max-h-96 overflow-y-auto custom-scrollbar`.
- Reason/source color maps (`WASTE_REASON_STYLES`, `WASTE_SOURCE_STYLES`, donut colors) are shared file-level constants — consistent across tabs.

### Tab 2 — Analytics
- Range selector 7/14/30 (`waste.analytics.range{7,14,30}` keys — correct Arabic plural forms per range). In-flight spinner derived from `analytics.range.days !== days` (no state, no stuck spinners; clicking the active range re-fetches).
- KPI StatCards: total waste cost (rose icon tone, log-count subtitle), cost/day, recoverable cost (emerald, explanatory subtitle), today's cost, servings wasted, worst item (amber tone + cost sub).
- Charts: daily cost trend MiniBarChart (rose→orange gradient), reason DonutChart (fixed per-reason palette, compact-money center + legend), shift MiniBarChart (teal).
- Tables: top wasted items (item/count/servings/cost) and the **ingredient loss breakdown** (highlighted `border-primary/40` card, "recipe-standard analysis" subtitle) — localized ingredient names, qty+unit, cost. Empty state when no logs in range.

### Tab 3 — Prep Plan
- "Run analysis" button (waste:manage) with spinner → POST `/api/tenant/waste/prep` → toast "New suggestions: N" / "No new suggestions…" + refresh.
- Pending suggestion cards: localized item name, `currentPrep → suggestedPrep` (RTL-aware arrow), amber delta badge "−N/day" (dir=ltr), emerald est. saving/day, confidence % + Progress bar, collapsible factor breakdown (sold / wasted / over-prep waste / window days / avg daily demand), Accept (emerald, check) / Dismiss (ghost, X) → PATCH + local setData move to history + toast.
- Empty state explains the 14-day window + over-prep waste requirement. History list (ACCEPTED/DISMISSED badges) with `max-h-96` scroll.

### Tab 4 — Surplus Specials
- "Generate specials" (waste:manage) — SLOW call: button disabled + spinner + hint "AI is composing specials…".
- Cards styled like menu entries: gradient header with localized name/description, AI/RULE badge, "Based on: X" + "Uses N unit of X surplus" (unit resolved from context ingredients) + "N servings from surplus" badges; body shows suggested price (large) + cost, emerald potential recovery, margin %, confidence Progress, collapsible per-serving composition table; Publish (primary, megaphone icon) / Dismiss → PATCH `{action}` → toast "Published to the Specials category" on publish + local state move (publish patches `status: PUBLISHED` + `publishedMenuItemId` from the response). History list (PUBLISHED/DISMISSED).

## Verification
- **tsc**: `bunx tsc --noEmit` (excluding examples/skills) → ZERO output.
- **lint**: `bun run lint` → exit 0, no warnings. NOTE: the repo enables `react-hooks/set-state-in-effect` as an ERROR — the initial draft had 3 violations (recent-feed seeding effect, range-spinner clearing effect, scale-tare-on-item-change effect); all three were refactored away (derived merged feed, derived rangePending, handler-based tare) — final code has NO setState-in-effect.
- **dev.log / live browser QA** (agent-browser, OWNER maya@brewhouse.demo):
  - Nav shows "تتبع الهدر" between Smart and Menu; route `#/dashboard/waste` renders the workspace in Arabic RTL.
  - Context endpoint (backend agent had landed it): items load localized; selected Cappuccino shows "وزن الحصة القياسي: 168 غ" + "تكلفة الحصة: 5,70 US$"; +1 serving → 168 g, submit enables; Simulate weighing animated to 157 g with "≈ 0,9 حصة" derived, ends "قراءة مستقرة".
  - Ingredient mode: g-based ingredient → "En stock : 3 800 g" + "Poids (g)"; unit-based → "En stock : 110 unit" + "Quantité (Unité)" (French locale tested).
  - Backend waste analytics/prep/specials currently 500 (Task 2-a mid-build: Prisma `wasteLog` model not pushed yet — `db.wasteLog` undefined). Each tab degrades correctly: per-tab destructive alert + retry; recent feed shows its empty state; POST waste shows the server's error message verbatim in the toast; slow "generate specials" showed disabled button + hint then the server error toast.
  - STAFF (kitchen@brewhouse-coffee-lab.demo): sees the view + form, but ZERO delete/run/generate/publish controls (waste:manage gated) — verified by snapshot counts.
  - Language switch ar→en→fr verified on all four tabs (tabs, KPIs, prep/specials titles all localized).
  - Mobile 375px: `scrollWidth === clientWidth` (no page overflow); programmatic checks: no button outside viewport or its card.
- **Keys**: all 144 `t()` keys used by the view verified present in ar/en/fr (scripted cross-check, each ≥3 occurrences).

## Deviations / notes for other agents
1. **Tabs use `forceMount`** (with `data-[state=inactive]:hidden`) — deviation from smart-view's lazy tabs, intentional so the logging form/scale/analysis state survives tab switches; consequence: all four list endpoints fetch once on view mount (parallel, cheap).
2. **Recent feed is a derived merge** (local prepends + analytics recentLogs, id-deduped, local deletes filtered) instead of a state copy seeded by an effect — required by the `set-state-in-effect` lint rule; behavior matches the spec (no analytics refetch on log; re-seeds on refresh/range change).
3. **INGREDIENT unit-based quantity is sent in the `servings` field** — the POST contract only exposes `weightGrams`/`servings`, so a "unit" ingredient's discarded count rides in `servings`. Backend (2-a): please confirm/treat INGREDIENT + `servings` as the raw unit count.
4. Backend error strings are surfaced verbatim in toasts (spec asked for exactly that on 400s) — they are currently English-only server-side; fine for now.
5. PATCH specials publish returns `{ menuItemId }` — used to set `publishedMenuItemId` in the local state move.
6. `inventory.movementWaste` key added to all three dicts as instructed (inventory-view wiring is another agent's task — not touched).
7. Backend state at time of testing: `GET /context` 200 (fully working); `GET /waste?days`, `GET/POST /waste/prep`, `GET/POST /waste/specials`, and waste POST/DELETE hit `db.wasteLog`/`db.wasteSpecial` `undefined` → 500 until Task 2-a pushes the Prisma schema (`bun run db:push`). Frontend is contract-complete and degrades gracefully meanwhile.
