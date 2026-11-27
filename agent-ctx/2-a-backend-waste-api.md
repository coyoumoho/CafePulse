# Task 2-a — Backend: Phase 5 Waste Tracking API routes

Agent: backend-waste-api
Date: 2025-06
Project: /home/z/my-project (CafePulse, Next.js 16 + TS + Prisma SQLite)

## Scope

Implemented the 7 Phase 5 API routes under `src/app/api/tenant/waste/`, wiring the
existing engine (`src/lib/waste.ts`) and types (`src/lib/types.ts` Phase 5 section)
to HTTP. No engine, type, permission, schema, component, or translation files were
modified. No bugs were found in `src/lib/waste.ts` — it was used as-is.

## Created files

1. `src/app/api/tenant/waste/route.ts` — GET analytics + POST waste logging
2. `src/app/api/tenant/waste/[id]/route.ts` — DELETE a waste log
3. `src/app/api/tenant/waste/context/route.ts` — GET logging-form context
4. `src/app/api/tenant/waste/prep/route.ts` — GET prep list + POST run engine
5. `src/app/api/tenant/waste/prep/[id]/route.ts` — PATCH accept/dismiss prep suggestion
6. `src/app/api/tenant/waste/specials/route.ts` — GET specials list + POST run engine
7. `src/app/api/tenant/waste/specials/[id]/route.ts` — PATCH publish/dismiss special

## Route / verb / permission matrix

| Route | Verb | Permission | Roles | Notes |
|---|---|---|---|---|
| `/api/tenant/waste?days=N` | GET | `waste:read` | OWNER/MANAGER/STAFF | days optional, default 7; non-integer → 400; out-of-range ints clamped to 1..90 (MAX_ANALYTICS_DAYS). Returns `{ analytics }` |
| `/api/tenant/waste` | POST | `waste:log` | OWNER/MANAGER/STAFF | Manual validation (kind/menuItemId/ingredientId required per kind, weightGrams >0 ≤100000, servings >0 ≤500, source/reason/shift via isWaste* guards, note ≤280). Engine error → 400. Success → 201 `{ log, analysis, stockImpact }` + WASTE_LOGGED audit |
| `/api/tenant/waste/[id]` | DELETE | `waste:manage` | OWNER/MANAGER | findFirst tenant-scoped, 404 if missing; stock NOT restored; WASTE_LOG_DELETED audit `{ id, cost }`; `{ ok: true }` |
| `/api/tenant/waste/context` | GET | `waste:read` | OWNER/MANAGER/STAFF | `buildWasteContext` → `{ items, ingredients }` |
| `/api/tenant/waste/prep` | GET | `waste:read` | OWNER/MANAGER/STAFF | `listPrepAdjustments` → `{ pending, history }` |
| `/api/tenant/waste/prep` | POST | `waste:manage` | OWNER/MANAGER | `runPrepAnalysis` → 201 `{ generated, suggestions }` + PREP_ANALYSIS_RUN audit |
| `/api/tenant/waste/prep/[id]` | PATCH | `waste:manage` | OWNER/MANAGER | body `{ status: ACCEPTED \| DISMISSED }`; only PENDING rows changeable (400 otherwise); inline PrepAdjustmentDTO mapper with nameAr/nameFr enrichment from live menu (menuItem findFirst tenant-scoped); PREP_SUGGESTION_ACCEPTED/DISMISSED audit `{ id, suggestedPrep, dailySaving }`; `{ suggestion }` |
| `/api/tenant/waste/specials` | GET | `waste:read` | OWNER/MANAGER/STAFF | `listSpecialSuggestions` → `{ pending, history }` |
| `/api/tenant/waste/specials` | POST | `waste:manage` | OWNER/MANAGER | `generateSpecialSuggestions` → 201 `{ generated, suggestions }` + SPECIALS_GENERATED audit (LLM naming may take seconds; no timeout added) |
| `/api/tenant/waste/specials/[id]` | PATCH | `waste:manage` | OWNER/MANAGER | body `{ action: PUBLISH \| DISMISS }`; PUBLISH → `publishSpecial` (error → 400) + SPECIAL_PUBLISHED audit `{ menuItemId, price }` → `{ menuItemId }`; DISMISS → only PENDING (400 otherwise), SPECIAL_DISMISSED audit → `{ ok: true }`; invalid action → 400 |

All routes use `withAuth({ permission, requireTenant: true })`; every DB access is
scoped by `ctx.tenantId` (dynamic routes load via `findFirst({ where: { id, tenantId } })`
so foreign ids are indistinguishable 404s). Audit entries use `logAudit` with
actorEmail/actorName from ctx. Error logging prefix style:
`[tenant/waste ... GET|POST|PATCH|DELETE] failed`.

## Patterns followed

- Route style copied from `inventory/ingredients`, `inventory/restock`,
  `smart/forecast`, `smart/pricing/rules/[id]`, `inventory/movements` (numeric query
  param validation).
- Next.js 16 async params: `withAuth<{ id: string }>` + `const { id } = await route.params`.
- Validation: manual `Number.isFinite`/`Number.isInteger` checks, `String().trim()`,
  stable simple English error messages via `jsonError(msg, 400)`.
- No `any`, no emojis, English comments, existing import order (next/server, db,
  auth, rbac, audit, engine, types).

## Verification

- `bunx tsc --noEmit`: only the 2 pre-existing errors in `examples/` and `skills/`
  (explicitly out of scope); zero errors in `src/`.
- `bun run lint`: clean (no output).
- Smoke test: all 7 endpoints return the expected RBAC `401 UNAUTHENTICATED` JSON
  without a session cookie, proving modules compile and `withAuth` wraps them;
  static segments (context/prep/specials) correctly win over `[id]`.

## Notes for the frontend agent (Task 2-b)

- POST waste success payload is the `LogWasteResponse` spread at top level:
  `{ log, analysis, stockImpact }` (status 201).
- GET waste analytics: `{ analytics: WasteAnalytics }`; `days` non-integer → 400
  message "Days must be an integer between 1 and 90."
- POST prep/specials return 201 with `{ generated, suggestions }`.
- PATCH prep returns `{ suggestion: PrepAdjustmentDTO }`; PATCH specials PUBLISH
  returns `{ menuItemId }`, DISMISS returns `{ ok: true }`.
- DELETE waste log returns `{ ok: true }`; 404 message "Waste log not found."
- Error messages are plain English (frontend maps them via i18n); keep them stable.
