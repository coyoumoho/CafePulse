# Task 8-a — Smart Module UI (Phase 4 frontend)

**Agent**: smart-view UI agent
**Scope**: `src/components/dashboard/smart-view.tsx` (new), `dashboard-shell.tsx` + `page.tsx` wiring only.

## Files

- **CREATED `src/components/dashboard/smart-view.tsx`** (~2100 lines) — single well-organized
  file exporting `SmartView`, mirroring margins-view/inventory-view conventions:
  - `SmartView`: header (BrainCircuit icon, `smart.title`/`smart.subtitle`), RefreshButton
    (refreshes all 4 feeds), combined destructive error Alert + retry, shadcn `Tabs`
    (forecast default). Fetches at SmartView level via `useApiData`:
    `/api/tenant/smart/forecast`, `/api/tenant/smart/pricing`, `/api/tenant/smart/weather`,
    `/api/tenant/smart/events` — passes data + stable `refresh`/`setData` handles down.
  - **Forecast tab** (`ForecastTab`): run bar (Play icon → POST forecast, spinner +
    `smart.forecast.running`, `setData` + `smart.forecast.ran` toast, `smart.runError`
    fallback); empty-state card when `hasRun=false`; 4 KPI StatCards (avg confidence,
    predicted servings tomorrow = Σ `items[].perDay[0].predictedDemand`, items covered,
    ingredients with shortfall in `prepByDay[0]`); horizon/dataWindow meta line via
    `smart.forecast.daysUnit`; weather strip (7 run days, horizontal scroll, Intl weekday
    labels, per-condition lucide icons, ArrowUp/ArrowDown temps, manual/simulated badge,
    per-day edit → WeatherOverrideDialog); calendar events card (list + ×impact badge,
    add/edit/delete, EventDialog); forecast items table sorted by tomorrow demand desc
    (max-h-[28rem] scroll, category as small text, prep chip, tiered ConfidenceBadge with
    sr-only labels, ChevronDown expands one row showing all 7 per-day rows with
    base/dow/weather/event/trend chips — multipliers only when |factor−1| > 0.05);
    prep plan card (day Select, needed/stock/shortfall-destructive or covered-success
    badges, amber dot for isLow, `smart.prep.noRecipes` when all zero) + AI insights card
    (Sparkles, POST `/api/tenant/smart/insights {lang}`, result in whitespace-pre-wrap +
    model caption, kept in local state only); run history card (relative time, item count,
    ConfidenceBadge).
  - **Pricing tab** (`PricingTab`): rules table (trigger badges amber/emerald/muted,
    schedule `HH:MM – HH:MM` + narrow weekday labels or `smart.rules.allDays`, scope +
    category, signed % adjustment colored emerald(discount)/amber(surcharge), guardrail,
    priority, isActive Switch → immediate PATCH `{isActive}` + toast, edit/delete);
    RuleDialog (name 2–60, trigger/scope Selects, CATEGORY → category Select fed by
    GET `/api/tenant/categories` via useApiData in PricingTab, HIGH_MARGIN → margin
    threshold, 7 aria-pressed day toggle buttons, two `type="time"` inputs HH:MM↔minutes
    with end>start gate, adjustmentPct step 0.5 / minMarginPct / priority + hints,
    isActive Switch; submit disabled until name/days/time/category/numbers valid — rest
    server-validated and toasted); rule delete uses AlertDialog exactly like
    inventory-view (title `smart.rules.deleteTitle`, desc `deleteDesc {name}`,
    cancel `common.cancel`, destructive action `common.delete`).
  - **Live price board**: all items with `hasRule` first, subtle highlight row, base/now
    prices (formatMoney, now bold + colored by adjustment sign), clamped amber mini-badge,
    rule badge, margin `base% → final%` (final red when negative); info Alert
    `smart.board.noRules` when no ACTIVE rules; auto-refresh every 60s via
    `setInterval(refreshPricing)` with cleanup; caption `smart.board.refreshedAt` with
    `formatTime(data.now)`.
  - **Adjustment log**: time/item/change (base → adjusted + signed %)/margin/source badge
    (ORDER teal, PREVIEW muted)/clamped badge; max-h-96 custom-scrollbar.
  - All toasts via `sonner` (matches inventory-view). All text via `t()` keys from the
    provided list (+ pre-existing `common.*`, `analytics.noData`). RTL-safe: logical
    `text-start/ms-/me-/ps-/pe-` classes, `dir="ltr"` wraps on signed numbers/×/→.
    Responsive: KPI grid `sm:grid-cols-2 xl:grid-cols-4`, tables in `overflow-auto`
    wrappers with `min-w-*`, cards stack on mobile, 44px day-toggle targets.

- **EDITED `src/components/dashboard/dashboard-shell.tsx`**: added `BrainCircuit` +
  `SmartView` imports; nav item `{ icon: BrainCircuit, label: t("nav.smart"), target:
  "dashboard/smart" }` gated by `can(user?.role, "smart:read")` placed right after the
  analytics block (Analytics, Reports, Margins, Smart Module); route case
  `route === "dashboard/smart" ? <SmartView />` after margins.

- **EDITED `src/app/page.tsx`**: added `"dashboard/smart"` to DASHBOARD_VIEWS (after
  `dashboard/margins`).

## Deviations from spec (minor, deliberate)

1. **Dialog form state lives in the parent tab** (set imperatively in open handlers,
   inventory-view pattern) instead of reset-in-`useEffect` — the project's ESLint
   enforces `react-hooks/set-state-in-effect` (no synchronous setState in effects), so
   the effect-reset pattern fails lint. Same UX, lint-clean.
2. **Rule delete confirm action** labeled `common.delete` (inventory-view convention)
   rather than reusing `smart.rules.deleteTitle` as the button label.
3. **Run bar hidden when `hasRun=false`** (the empty-state card already contains the run
   button — avoids duplicate buttons).
4. **Weather revert button disabled** when the day's source is SIMULATED (reverting a
   non-override is a pointless 400).
5. **Board "no rules" Alert** keyed to *no active rules* (covers empty + all-inactive,
   matching the key text); board sorted with hasRule items first per spec.
6. **Event delete is immediate** (no AlertDialog) — no i18n keys were provided for an
   event-delete confirm; toasts `smart.events.deleted`.
7. `smart.forecast.colCategory` key unused (category rendered as small text inside the
   item cell per spec's column list).

## Status

- `bun run lint`: **clean** (0 problems).
- `bunx tsc --noEmit`: **0 errors in my files** (remaining errors are in
  `src/app/api/tenant/staff/*`, `src/lib/rbac.ts`, `examples/`, `skills/` — other
  agents' files).
- Dev server compiles the new bundle fine (`GET / 200`).

## Backend must provide (verified against UI expectations)

- All endpoints in the task contract; `/api/tenant/categories` → `{ categories: CategoryDTO[] }`
  (used for the CATEGORY scope select).
- 400 validation errors as English strings in `{ error }` — displayed in destructive
  toasts as-is.
- `POST /api/tenant/smart/insights` accepts `{ lang }` and may take ~30s (UI shows a
  persistent spinner; no client timeout).
- Events: UI sends `notes` as a string (empty string = clear, inventory convention).
- Rules: UI sends the full body on PATCH (all fields), `daysOfWeek` as 0–6 ints,
  `categoryId: null` unless scope CATEGORY, integer `priority`.
- Weather delete via `?date=YYYY-MM-DD` query param.
