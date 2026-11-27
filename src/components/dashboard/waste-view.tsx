"use client";

// Phase 5 Waste Tracking — a four-tab workspace on one screen:
//
//   • Log Waste        — scale / POS / manual intake with a kitchen-scale
//                        simulator, instant recipe-standard loss analysis and
//                        the recent waste feed (delete gated by waste:manage).
//   • Analytics        — range-scoped waste KPIs, daily cost trend, reason
//                        donut, shift bars, top wasted items and the
//                        ingredient loss breakdown table.
//   • Prep Plan        — over-prep engine suggestions (accept / dismiss) with
//                        the factor breakdown and the decision history.
//   • Surplus Specials — AI / rule-composed surplus rescue specials with
//                        margin math, per-serving composition and one-click
//                        publish to the menu.
//
// All endpoints are tenant-scoped under /api/tenant/waste/* and gated by
// waste:read / waste:log / waste:manage server-side; the sidebar only shows
// this view to roles that can read it. Tab contents stay mounted (forceMount)
// so the logging form, scale reading and last analysis survive tab switches.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Banknote,
  CalendarDays,
  Carrot,
  Check,
  ChevronDown,
  History,
  Loader2,
  Megaphone,
  PackageMinus,
  PackageOpen,
  Play,
  Recycle,
  RotateCcw,
  Scale,
  Sparkles,
  Sun,
  Trash2,
  TriangleAlert,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { DonutChart, MiniBarChart } from "@/components/shared/charts";
import { RefreshButton } from "@/components/shared/refresh-button";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { formatMoney, formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  WASTE_REASONS,
  WASTE_SHIFTS,
  WASTE_SOURCES,
  type LogWasteResponse,
  type PrepAdjustmentDTO,
  type PrepListResponse,
  type PrepRunResponse,
  type SpecialSuggestionDTO,
  type SpecialsListResponse,
  type SpecialsRunResponse,
  type WasteAnalytics,
  type WasteContextIngredient,
  type WasteContextItem,
  type WasteContextResponse,
  type WasteLogDTO,
  type WasteReason,
  type WasteShift,
  type WasteSource,
} from "@/lib/types";

/* ------------------------------ helpers ------------------------------ */

const WASTE_REASON_KEYS: Record<WasteReason, string> = {
  OVER_PREP: "waste.reason.overPrep",
  EXPIRED: "waste.reason.expired",
  SPILLED: "waste.reason.spilled",
  QUALITY: "waste.reason.quality",
  CUSTOMER_RETURN: "waste.reason.customerReturn",
  PREP_ERROR: "waste.reason.prepError",
  OTHER: "waste.reason.other",
};

const WASTE_REASON_STYLES: Record<WasteReason, string> = {
  OVER_PREP: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  EXPIRED: "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-400",
  SPILLED: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-400",
  QUALITY: "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-400",
  CUSTOMER_RETURN: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400",
  PREP_ERROR: "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400",
  OTHER: "border-border bg-muted text-muted-foreground",
};

/** Fixed donut colors per reason — consistent with the badge palette. */
const WASTE_REASON_COLORS: Record<WasteReason, string> = {
  OVER_PREP: "#f59e0b",
  EXPIRED: "#ea580c",
  SPILLED: "#14b8a6",
  QUALITY: "#9333ea",
  CUSTOMER_RETURN: "#f43f5e",
  PREP_ERROR: "#dc2626",
  OTHER: "#64748b",
};

const WASTE_SOURCE_KEYS: Record<WasteSource, string> = {
  SCALE: "waste.source.scale",
  POS: "waste.source.pos",
  MANUAL: "waste.source.manual",
};

const WASTE_SOURCE_STYLES: Record<WasteSource, string> = {
  SCALE: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-400",
  POS: "border-orange-500/30 bg-orange-500/10 text-orange-700 dark:text-orange-400",
  MANUAL: "border-border bg-muted text-muted-foreground",
};

const WASTE_SHIFT_KEYS: Record<WasteShift, string> = {
  MORNING: "waste.shift.morning",
  AFTERNOON: "waste.shift.afternoon",
  EVENING: "waste.shift.evening",
};

const RANGE_OPTIONS = [7, 14, 30] as const;

function unitLabelKey(unit: string): string {
  return unit === "g" ? "inventory.unitG" : unit === "ml" ? "inventory.unitMl" : "inventory.unitUnit";
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** POST /api/tenant/waste body (shift omitted in AUTO mode, note optional). */
interface WasteLogPayload {
  kind: "MENU_ITEM" | "INGREDIENT";
  menuItemId?: string;
  ingredientId?: string;
  weightGrams?: number;
  servings?: number;
  source: WasteSource;
  reason: WasteReason;
  shift?: WasteShift;
  note?: string;
}

/** PATCH /api/tenant/waste/specials/[id] → { menuItemId } | { ok: true }. */
interface SpecialsActionResponse {
  menuItemId?: string;
  ok?: boolean;
}

function ReasonBadge({ reason }: { reason: WasteReason }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", WASTE_REASON_STYLES[reason])}>
      {t(WASTE_REASON_KEYS[reason])}
    </Badge>
  );
}

function SourceBadge({ source }: { source: WasteSource }) {
  const { t } = useI18n();
  return (
    <Badge variant="outline" className={cn("font-medium", WASTE_SOURCE_STYLES[source])}>
      {t(WASTE_SOURCE_KEYS[source])}
    </Badge>
  );
}

function TabError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>{message}</span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("common.tryAgain")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-6">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

/* ------------------------------ view ------------------------------ */

export function WasteView() {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const canManage = can(role, "waste:manage");

  const [days, setDays] = useState<number>(7);

  const contextData = useApiData<WasteContextResponse>(
    "/api/tenant/waste/context",
    t("waste.loadError")
  );
  const analyticsData = useApiData<{ analytics: WasteAnalytics }>(
    `/api/tenant/waste?days=${days}`,
    t("waste.loadError")
  );
  const prepData = useApiData<PrepListResponse>("/api/tenant/waste/prep", t("waste.loadError"));
  const specialsData = useApiData<SpecialsListResponse>(
    "/api/tenant/waste/specials",
    t("waste.loadError")
  );

  const analytics = analyticsData.data?.analytics ?? null;
  const currency = analytics?.currency ?? "USD";

  // A fetch for the selected range is in flight while the loaded analytics
  // payload still belongs to a different range (derived — no state needed).
  const rangePending =
    !analyticsData.error && analyticsData.data?.analytics.range.days !== days;

  function changeDays(next: number) {
    if (next === days) {
      void analyticsData.refresh(); // clicking the active range re-fetches
      return;
    }
    setDays(next);
  }

  // Local "recent waste" feed overlays: freshly logged waste is prepended and
  // deleted ids filtered WITHOUT re-fetching analytics. The merged feed is
  // derived at render time, so a refreshed analytics payload re-seeds it
  // automatically (deduped by id).
  const [localPrepends, setLocalPrepends] = useState<WasteLogDTO[]>([]);
  const [localDeletedIds, setLocalDeletedIds] = useState<string[]>([]);

  const analyticsRecent = analyticsData.data?.analytics.recentLogs ?? [];
  const recentLogs = useMemo(() => {
    const deleted = new Set(localDeletedIds);
    const seen = new Set<string>();
    const merged: WasteLogDTO[] = [];
    for (const log of localPrepends) {
      if (deleted.has(log.id) || seen.has(log.id)) continue;
      seen.add(log.id);
      merged.push(log);
    }
    for (const log of analyticsRecent) {
      if (deleted.has(log.id) || seen.has(log.id)) continue;
      seen.add(log.id);
      merged.push(log);
    }
    return merged.slice(0, 60);
  }, [localPrepends, localDeletedIds, analyticsRecent]);

  function prependLog(log: WasteLogDTO) {
    setLocalPrepends((prev) => [log, ...prev]);
  }

  function removeLog(id: string) {
    setLocalDeletedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }

  function refreshAll() {
    void contextData.refresh();
    void analyticsData.refresh();
    void prepData.refresh();
    void specialsData.refresh();
  }

  const anyRefreshing =
    contextData.refreshing ||
    analyticsData.refreshing ||
    prepData.refreshing ||
    specialsData.refreshing;

  return (
    <section aria-labelledby="waste-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="waste-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <Recycle className="h-6 w-6 text-primary" aria-hidden="true" /> {t("waste.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("waste.subtitle")}</p>
        </div>
        <RefreshButton onClick={refreshAll} loading={anyRefreshing} />
      </div>

      <Tabs defaultValue="log" className="gap-4">
        <TabsList className="h-auto w-full flex-wrap gap-1 sm:h-9 sm:w-auto">
          <TabsTrigger value="log">{t("waste.tab.log")}</TabsTrigger>
          <TabsTrigger value="analytics">{t("waste.tab.analytics")}</TabsTrigger>
          <TabsTrigger value="prep">{t("waste.tab.prep")}</TabsTrigger>
          <TabsTrigger value="specials">{t("waste.tab.specials")}</TabsTrigger>
        </TabsList>

        {/* forceMount keeps form / scale / analysis state alive across switches. */}
        <TabsContent value="log" forceMount className="data-[state=inactive]:hidden">
          <LogWasteTab
            items={contextData.data?.items ?? []}
            ingredients={contextData.data?.ingredients ?? []}
            contextLoading={contextData.loading && !contextData.data}
            contextError={contextData.error}
            onRetryContext={() => void contextData.refresh()}
            recentLoading={analyticsData.loading && !analyticsData.data}
            recentLogs={recentLogs}
            onPrependLog={prependLog}
            onRemoveLog={removeLog}
            currency={currency}
            canManage={canManage}
          />
        </TabsContent>

        <TabsContent value="analytics" forceMount className="data-[state=inactive]:hidden">
          <AnalyticsTab
            analytics={analytics}
            loading={analyticsData.loading}
            error={analyticsData.error}
            days={days}
            rangePending={rangePending}
            onDaysChange={changeDays}
            onRetry={() => void analyticsData.refresh()}
            currency={currency}
          />
        </TabsContent>

        <TabsContent value="prep" forceMount className="data-[state=inactive]:hidden">
          <PrepTab
            data={prepData.data}
            loading={prepData.loading}
            error={prepData.error}
            onRetry={() => void prepData.refresh()}
            refresh={() => void prepData.refresh()}
            setData={prepData.setData}
            currency={currency}
            canManage={canManage}
          />
        </TabsContent>

        <TabsContent value="specials" forceMount className="data-[state=inactive]:hidden">
          <SpecialsTab
            data={specialsData.data}
            loading={specialsData.loading}
            error={specialsData.error}
            onRetry={() => void specialsData.refresh()}
            refresh={() => void specialsData.refresh()}
            setData={specialsData.setData}
            currency={currency}
            canManage={canManage}
            ingredients={contextData.data?.ingredients ?? []}
          />
        </TabsContent>
      </Tabs>
    </section>
  );
}

/* ------------------------------ tab 1: log ------------------------------ */

function LogWasteTab({
  items,
  ingredients,
  contextLoading,
  contextError,
  onRetryContext,
  recentLoading,
  recentLogs,
  onPrependLog,
  onRemoveLog,
  currency,
  canManage,
}: {
  items: WasteContextItem[];
  ingredients: WasteContextIngredient[];
  contextLoading: boolean;
  contextError: string | null;
  onRetryContext: () => void;
  recentLoading: boolean;
  recentLogs: WasteLogDTO[];
  onPrependLog: (log: WasteLogDTO) => void;
  onRemoveLog: (id: string) => void;
  currency: string;
  canManage: boolean;
}) {
  const { t, lang, pick } = useI18n();
  const money = (value: number) => formatMoney(value, currency, lang);

  const [kind, setKind] = useState<"MENU_ITEM" | "INGREDIENT">("MENU_ITEM");
  const [menuItemId, setMenuItemId] = useState("");
  const [ingredientId, setIngredientId] = useState("");
  const [source, setSource] = useState<WasteSource>("SCALE");
  const [reason, setReason] = useState<WasteReason>("OVER_PREP");
  const [shift, setShift] = useState<WasteShift | "AUTO">("AUTO");
  const [note, setNote] = useState("");
  const [weightInput, setWeightInput] = useState("");
  const [servingsInput, setServingsInput] = useState("");
  const [scaleWeight, setScaleWeight] = useState(0);
  const [weighing, setWeighing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<LogWasteResponse | null>(null);
  const [deleting, setDeleting] = useState<WasteLogDTO | null>(null);
  const scaleTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === menuItemId) ?? null,
    [items, menuItemId]
  );
  const selectedIngredient = useMemo(
    () => ingredients.find((i) => i.id === ingredientId) ?? null,
    [ingredients, ingredientId]
  );
  const servingWeight = selectedItem?.servingWeightGrams ?? null;
  const weighable = servingWeight != null && servingWeight > 0;
  const scaleMode = kind === "MENU_ITEM" && source === "SCALE" && weighable;
  const ingredientByWeight =
    selectedIngredient != null && (selectedIngredient.unit === "g" || selectedIngredient.unit === "ml");

  // Stop the ramp if the tab unmounts mid-weighing.
  useEffect(() => {
    return () => {
      if (scaleTimer.current !== null) clearInterval(scaleTimer.current);
    };
  }, []);

  /** Stops a running weighing animation (timer + weighing flag). */
  function stopScale() {
    if (scaleTimer.current !== null) {
      clearInterval(scaleTimer.current);
      scaleTimer.current = null;
    }
    setWeighing(false);
  }

  /** Selecting another item tares the scale (event handler, not an effect). */
  function selectMenuItem(id: string) {
    if (id !== menuItemId) {
      stopScale();
      setScaleWeight(0);
    }
    setMenuItemId(id);
  }

  /** Animates the readout ramping to a plausible weight (1-4 servings ± 8 %). */
  function simulateWeighing() {
    if (!servingWeight || servingWeight <= 0) return;
    stopScale();
    const servings = 1 + Math.floor(Math.random() * 4); // 1..4 servings
    const jitter = 1 + (Math.random() * 0.16 - 0.08); // ±8 %
    const target = Math.max(1, Math.round(servings * servingWeight * jitter));
    const TICKS = 30; // ~1.2 s at 40 ms per tick
    let tick = 0;
    setWeighing(true);
    scaleTimer.current = setInterval(() => {
      tick += 1;
      const progress = tick / TICKS;
      const eased = 1 - Math.pow(1 - progress, 2.2); // ease-out ramp
      const noise = (1 - progress) * target * 0.08 * Math.random(); // settling jitter
      setScaleWeight(Math.min(target, Math.round(target * eased + noise)));
      if (tick >= TICKS) {
        if (scaleTimer.current !== null) {
          clearInterval(scaleTimer.current);
          scaleTimer.current = null;
        }
        setScaleWeight(target);
        setWeighing(false);
      }
    }, 40);
  }

  function tare() {
    stopScale();
    setScaleWeight(0);
  }

  function buildPayload(): WasteLogPayload | null {
    const payload: WasteLogPayload = { kind, source, reason };
    if (shift !== "AUTO") payload.shift = shift;
    if (note.trim()) payload.note = note.trim();
    if (kind === "MENU_ITEM") {
      if (!menuItemId) return null;
      payload.menuItemId = menuItemId;
      if (scaleMode) {
        if (scaleWeight > 0) payload.weightGrams = Math.round(scaleWeight);
        else return null;
      } else if (weighable) {
        const w = Number(weightInput);
        const s = Number(servingsInput);
        if (Number.isFinite(w) && w > 0) payload.weightGrams = w;
        else if (Number.isFinite(s) && s > 0) payload.servings = s;
        else return null;
      } else {
        const s = Number(servingsInput);
        if (Number.isFinite(s) && s > 0) payload.servings = s;
        else return null;
      }
    } else {
      if (!ingredientId) return null;
      payload.ingredientId = ingredientId;
      if (ingredientByWeight) {
        const w = Number(weightInput);
        if (Number.isFinite(w) && w > 0) payload.weightGrams = w;
        else return null;
      } else {
        const q = Number(servingsInput);
        if (Number.isFinite(q) && q > 0) payload.servings = q;
        else return null;
      }
    }
    return payload;
  }

  const draftPayload = buildPayload();
  const canSubmit = draftPayload !== null && !submitting;

  function logName(log: WasteLogDTO): string {
    if (log.kind === "MENU_ITEM") {
      const item = items.find((i) => i.id === log.menuItemId);
      return item ? pick(item, "name") : log.itemName;
    }
    const ing = ingredients.find((i) => i.id === log.ingredientId);
    return ing ? pick(ing, "name") : (log.ingredientName ?? log.itemName);
  }

  async function submitLog(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const payload = buildPayload();
    if (!payload) {
      toast.error(t("waste.log.needQty"));
      return;
    }
    setSubmitting(true);
    const res = await apiPost<LogWasteResponse>("/api/tenant/waste", payload);
    setSubmitting(false);
    if (res.ok && res.data) {
      toast.success(t("waste.log.success"));
      setLastResult(res.data);
      onPrependLog(res.data.log);
      // Reset the quantity fields for the next quick log; keep item + reason.
      setWeightInput("");
      setServingsInput("");
      setNote("");
      tare();
    } else {
      // Validation failures return a human-readable message — show it as-is.
      toast.error(res.error ?? t("waste.log.failed"));
    }
  }

  async function confirmDelete() {
    const target = deleting;
    setDeleting(null);
    if (!target) return;
    const res = await apiDelete<{ ok: boolean }>(`/api/tenant/waste/${target.id}`);
    if (res.ok) {
      toast.success(t("waste.log.deleted"));
      onRemoveLog(target.id);
    } else {
      toast.error(res.error ?? t("waste.log.failed"));
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* ── Left column: form + scale + instant analysis ─────────────────── */}
      <div className="space-y-4">
        <Card className="border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{t("waste.log.cardTitle")}</CardTitle>
            <CardDescription>{t("waste.log.cardHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            {contextError ? <TabError message={contextError} onRetry={onRetryContext} /> : null}
            {contextLoading ? (
              <div className="space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
                <Skeleton className="h-20 w-full" />
              </div>
            ) : (
              <form onSubmit={submitLog} className="space-y-4">
                {/* Kind segment control */}
                <div
                  role="group"
                  aria-label={t("waste.log.kindLabel")}
                  className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
                >
                  {(["MENU_ITEM", "INGREDIENT"] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={kind === k}
                      onClick={() => setKind(k)}
                      className={cn(
                        "flex h-10 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors",
                        kind === k
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {k === "MENU_ITEM" ? (
                        <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Carrot className="h-4 w-4" aria-hidden="true" />
                      )}
                      {t(k === "MENU_ITEM" ? "waste.log.kindMenuItem" : "waste.log.kindIngredient")}
                    </button>
                  ))}
                </div>

                {kind === "MENU_ITEM" ? (
                  <div className="space-y-2">
                    <Label htmlFor="waste-item">{t("waste.log.selectItem")}</Label>
                    <Select value={menuItemId} onValueChange={selectMenuItem}>
                      <SelectTrigger id="waste-item" className="w-full">
                        <SelectValue placeholder={t("waste.log.selectItem")} />
                      </SelectTrigger>
                      <SelectContent>
                        {items.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {pick(item, "name")}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedItem ? (
                      weighable ? (
                        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                          <span className="tabular-nums" dir="ltr">
                            {t("waste.log.servingWeight", {
                              weight: formatNumber(Math.round(servingWeight ?? 0), lang),
                            })}
                          </span>
                          <span className="tabular-nums">
                            {t("waste.log.costPerServing", { cost: money(selectedItem.costPerServing) })}
                          </span>
                        </p>
                      ) : (
                        <p className="text-xs text-amber-600 dark:text-amber-400">
                          {t("waste.log.noWeighable")}
                        </p>
                      )
                    ) : null}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="waste-ingredient">{t("waste.log.selectIngredient")}</Label>
                    <Select value={ingredientId} onValueChange={setIngredientId}>
                      <SelectTrigger id="waste-ingredient" className="w-full">
                        <SelectValue placeholder={t("waste.log.selectIngredient")} />
                      </SelectTrigger>
                      <SelectContent>
                        {ingredients.map((ing) => (
                          <SelectItem key={ing.id} value={ing.id}>
                            {pick(ing, "name")}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedIngredient ? (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {t("waste.log.stockAvailable", {
                          qty: formatNumber(round1(selectedIngredient.stockQty), lang),
                          unit: selectedIngredient.unit,
                        })}
                      </p>
                    ) : null}
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="waste-source">{t("waste.log.source")}</Label>
                    <Select
                      value={source}
                      onValueChange={(v) => {
                        stopScale(); // freeze the readout when leaving SCALE mode
                        setSource(v as WasteSource);
                      }}
                    >
                      <SelectTrigger id="waste-source" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WASTE_SOURCES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {t(WASTE_SOURCE_KEYS[s])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="waste-reason">{t("waste.log.reason")}</Label>
                    <Select value={reason} onValueChange={(v) => setReason(v as WasteReason)}>
                      <SelectTrigger id="waste-reason" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WASTE_REASONS.map((r) => (
                          <SelectItem key={r} value={r}>
                            {t(WASTE_REASON_KEYS[r])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="waste-shift">{t("waste.log.shift")}</Label>
                    <Select
                      value={shift}
                      onValueChange={(v) => setShift(v as WasteShift | "AUTO")}
                    >
                      <SelectTrigger id="waste-shift" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="AUTO">{t("waste.log.shiftAuto")}</SelectItem>
                        {WASTE_SHIFTS.map((s) => (
                          <SelectItem key={s} value={s}>
                            {t(WASTE_SHIFT_KEYS[s])}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="waste-note">{t("waste.log.note")}</Label>
                    <Input
                      id="waste-note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      maxLength={200}
                      placeholder={t("waste.log.notePlaceholder")}
                    />
                  </div>
                </div>

                {/* Quantity entry — replaced by the scale readout in SCALE mode */}
                {scaleMode ? (
                  <p className="rounded-lg border border-dashed bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                    {t("waste.log.fromScale")}{" "}
                    <span className="font-semibold text-foreground tabular-nums" dir="ltr">
                      {formatNumber(Math.round(scaleWeight), lang)} g
                    </span>
                  </p>
                ) : kind === "MENU_ITEM" ? (
                  weighable ? (
                    <div className="space-y-2">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="waste-weight">{t("waste.log.weight")}</Label>
                          <Input
                            id="waste-weight"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            dir="ltr"
                            value={weightInput}
                            onChange={(e) => setWeightInput(e.target.value)}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="waste-servings">{t("waste.log.servings")}</Label>
                          <Input
                            id="waste-servings"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            dir="ltr"
                            value={servingsInput}
                            onChange={(e) => setServingsInput(e.target.value)}
                          />
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">{t("waste.log.eitherHint")}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="waste-servings">{t("waste.log.servings")}</Label>
                      <Input
                        id="waste-servings"
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        dir="ltr"
                        value={servingsInput}
                        onChange={(e) => setServingsInput(e.target.value)}
                      />
                    </div>
                  )
                ) : (
                  <div className="space-y-2">
                    {ingredientByWeight ? (
                      <>
                        <Label htmlFor="waste-weight">
                          {selectedIngredient?.unit === "ml"
                            ? t("waste.log.weightMl")
                            : t("waste.log.weight")}
                        </Label>
                        <Input
                          id="waste-weight"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          dir="ltr"
                          value={weightInput}
                          onChange={(e) => setWeightInput(e.target.value)}
                        />
                      </>
                    ) : (
                      <>
                        <Label htmlFor="waste-servings">
                          {selectedIngredient
                            ? t("waste.log.qtyUnit", { unit: t(unitLabelKey(selectedIngredient.unit)) })
                            : t("waste.log.servings")}
                        </Label>
                        <Input
                          id="waste-servings"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="any"
                          dir="ltr"
                          value={servingsInput}
                          onChange={(e) => setServingsInput(e.target.value)}
                        />
                      </>
                    )}
                  </div>
                )}

                <Button type="submit" className="h-10 w-full gap-2 sm:w-auto" disabled={!canSubmit}>
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  {submitting ? t("waste.log.submitting") : t("waste.log.submit")}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        {/* ── Kitchen scale simulator (flagship interaction) ─────────────── */}
        {scaleMode && servingWeight ? (
          <Card className="overflow-hidden border-border/80 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Scale className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                {t("waste.log.scaleTitle")}
              </CardTitle>
              <CardDescription>{t("waste.log.scaleHint")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="rounded-xl bg-zinc-950 p-5 text-center" dir="ltr">
                <p
                  className="font-mono text-5xl font-bold tabular-nums tracking-tight text-emerald-400"
                  role="status"
                  aria-live="polite"
                >
                  {formatNumber(Math.round(scaleWeight), lang)}
                  <span className="ms-2 align-middle font-sans text-lg font-medium text-emerald-500/80">
                    g
                  </span>
                </p>
                <p className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.2em] text-emerald-500/70">
                  {weighing ? t("waste.log.scaleWeighing") : t("waste.log.scaleStable")}
                </p>
              </div>
              <p className="text-center text-xs text-muted-foreground tabular-nums">
                {t("waste.log.scaleServings", {
                  count: formatNumber(round1(scaleWeight / servingWeight), lang),
                })}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  onClick={() => setScaleWeight((w) => w + servingWeight)}
                >
                  {t("waste.log.scaleAddServing")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  onClick={() => setScaleWeight((w) => w + 100)}
                >
                  {t("waste.log.scaleAdd100")}
                </Button>
                <Button type="button" variant="outline" className="h-11" onClick={tare}>
                  {t("waste.log.scaleTare")}
                </Button>
                <Button
                  type="button"
                  className="h-11 gap-1.5"
                  onClick={simulateWeighing}
                  disabled={weighing}
                >
                  {weighing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Scale className="h-4 w-4" aria-hidden="true" />
                  )}
                  {t("waste.log.scaleSimulate")}
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {/* ── Instant analysis of the last logged waste ──────────────────── */}
        {lastResult ? (
          <Card className="border-destructive/30 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <TriangleAlert className="h-4.5 w-4.5 text-destructive" aria-hidden="true" />
                {t("waste.log.analysisTitle")}
              </CardTitle>
              <CardDescription className="truncate">{logName(lastResult.log)}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {lastResult.analysis.measuredWeightGrams != null ? (
                  <span className="tabular-nums" dir="ltr">
                    {t("waste.log.measuredWeight", {
                      weight: formatNumber(Math.round(lastResult.analysis.measuredWeightGrams), lang),
                    })}
                  </span>
                ) : null}
                <Badge
                  variant="outline"
                  className={cn(
                    "font-medium",
                    lastResult.analysis.method === "WEIGHT"
                      ? "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-400"
                      : "border-border bg-muted text-muted-foreground"
                  )}
                >
                  {t(
                    lastResult.analysis.method === "WEIGHT"
                      ? "waste.log.methodWeight"
                      : "waste.log.methodServings"
                  )}
                </Badge>
                <span className="text-muted-foreground tabular-nums">
                  {t("waste.log.derivedServings", {
                    count: formatNumber(round1(lastResult.analysis.servings), lang),
                  })}
                </span>
              </div>

              {lastResult.analysis.lines.length > 0 ? (
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("waste.log.lossBreakdown")}
                  </p>
                  <div className="overflow-hidden rounded-lg border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/40 text-start text-xs uppercase tracking-wide text-muted-foreground">
                          <th scope="col" className="px-3 py-2 text-start font-medium">
                            {t("waste.log.colIngredient")}
                          </th>
                          <th scope="col" className="px-3 py-2 text-end font-medium">
                            {t("waste.log.colQty")}
                          </th>
                          <th scope="col" className="px-3 py-2 text-end font-medium">
                            {t("waste.log.colCost")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {lastResult.analysis.lines.map((line) => (
                          <tr key={line.ingredientId} className="border-b last:border-0">
                            <td className="px-3 py-2">{pick(line, "name")}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums" dir="ltr">
                              {formatNumber(round1(line.qty), lang)} {line.unit}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">
                              {money(line.cost)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              <div className="rounded-lg bg-destructive/5 p-3">
                <p className="text-xs font-medium text-muted-foreground">
                  {t("waste.log.estimatedCost")}
                </p>
                <p className="mt-0.5 text-3xl font-bold tabular-nums text-destructive">
                  {money(lastResult.analysis.estimatedCost)}
                </p>
                {!lastResult.analysis.costConfigured ? (
                  <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">
                    {t("waste.log.costNotConfigured")}
                  </p>
                ) : null}
              </div>

              {lastResult.stockImpact.length > 0 ? (
                <div>
                  <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("waste.log.stockImpact")}
                  </p>
                  <ul className="space-y-1 text-sm">
                    {lastResult.stockImpact.map((impact) => (
                      <li
                        key={impact.ingredientId}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{impact.name}</span>
                        <span
                          className="shrink-0 font-medium tabular-nums text-rose-600 dark:text-rose-400"
                          dir="ltr"
                        >
                          −{formatNumber(round1(Math.abs(impact.delta)), lang)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* ── Right column: recent waste feed ──────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("waste.log.recent")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {recentLoading ? (
            <ListSkeleton />
          ) : recentLogs.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <History className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("waste.log.recentEmpty")}</p>
            </div>
          ) : (
            <ul className="custom-scrollbar max-h-96 divide-y overflow-y-auto">
              {recentLogs.map((log) => (
                <li
                  key={log.id}
                  className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/40 sm:px-6"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="truncate text-sm font-medium">{logName(log)}</p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ReasonBadge reason={log.reason} />
                      <SourceBadge source={log.source} />
                      <Badge variant="secondary" className="font-normal text-muted-foreground">
                        {t(WASTE_SHIFT_KEYS[log.shift])}
                      </Badge>
                    </div>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      <span dir="ltr">
                        {log.method === "WEIGHT" && log.weightGrams != null
                          ? t("waste.log.weightCount", {
                              weight: formatNumber(Math.round(log.weightGrams), lang),
                            })
                          : t("waste.log.servingsCount", {
                              count: formatNumber(round1(log.servings), lang),
                            })}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelative(log.createdAt, lang)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{log.actorName}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-semibold tabular-nums text-destructive">
                      {money(log.estimatedCost)}
                    </span>
                    {canManage ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() => setDeleting(log)}
                        aria-label={`${t("common.delete")} — ${logName(log)}`}
                        title={t("common.delete")}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Delete confirmation ──────────────────────────────────────────── */}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("waste.log.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("waste.log.deleteDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {t("waste.log.deleteConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ------------------------------ tab 2: analytics ------------------------------ */

function AnalyticsTab({
  analytics,
  loading,
  error,
  days,
  rangePending,
  onDaysChange,
  onRetry,
  currency,
}: {
  analytics: WasteAnalytics | null;
  loading: boolean;
  error: string | null;
  days: number;
  rangePending: boolean;
  onDaysChange: (days: number) => void;
  onRetry: () => void;
  currency: string;
}) {
  const { t, lang, pick } = useI18n();
  const money = (value: number, opts?: { compact?: boolean }) =>
    formatMoney(value, currency, lang, opts);

  const kpis = analytics?.kpis;
  const hasLogs = (kpis?.logCount ?? 0) > 0;

  return (
    <div className="space-y-4">
      {/* Range selector (7 / 14 / 30 days) */}
      <div
        role="group"
        aria-label={t("waste.analytics.rangeAria")}
        className="flex flex-wrap items-center gap-1.5"
      >
        {RANGE_OPTIONS.map((d) => (
          <Button
            key={d}
            type="button"
            size="sm"
            variant={d === days ? "default" : "outline"}
            aria-pressed={d === days}
            className="h-8 gap-1.5"
            disabled={rangePending}
            onClick={() => onDaysChange(d)}
          >
            {rangePending && d === days ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {t(`waste.analytics.range${d}`)}
          </Button>
        ))}
      </div>

      {error ? <TabError message={error} onRetry={onRetry} /> : null}

      {loading && !analytics ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <Skeleton className="h-56 lg:col-span-3" />
            <Skeleton className="h-56 lg:col-span-2" />
          </div>
        </div>
      ) : null}

      {analytics && kpis ? (
        <>
          {/* ── KPI row ──────────────────────────────────────────────────── */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard
              icon={Banknote}
              label={t("waste.analytics.kpiTotal")}
              value={money(kpis.totalCost, { compact: true })}
              sub={t("waste.analytics.subtitle", { count: formatNumber(kpis.logCount, lang) })}
              iconClassName="bg-rose-500/10 text-rose-600 dark:text-rose-400"
            />
            <StatCard
              icon={CalendarDays}
              label={t("waste.analytics.kpiCostDay")}
              value={money(kpis.costPerDay)}
            />
            <StatCard
              icon={RotateCcw}
              label={t("waste.analytics.kpiRecoverable")}
              value={money(kpis.recoverableCost, { compact: true })}
              sub={t("waste.analytics.kpiRecoverableSub")}
              iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            />
            <StatCard
              icon={Sun}
              label={t("waste.analytics.kpiToday")}
              value={money(kpis.todayCost)}
            />
            <StatCard
              icon={PackageMinus}
              label={t("waste.analytics.kpiServings")}
              value={formatNumber(round1(kpis.totalServings), lang)}
            />
            <StatCard
              icon={TriangleAlert}
              label={t("waste.analytics.kpiWorst")}
              value={kpis.worstItemName ?? t("waste.analytics.kpiWorstNone")}
              sub={kpis.worstItemName ? money(kpis.worstItemCost) : undefined}
              iconClassName={
                kpis.worstItemName
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : undefined
              }
            />
          </div>

          {!hasLogs ? (
            <Card className="border-border/80 shadow-sm">
              <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
                <Recycle className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">{t("waste.analytics.empty")}</p>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* ── Trend + reason donut ──────────────────────────────────── */}
              <div className="grid gap-4 lg:grid-cols-5">
                <Card className="border-border/80 shadow-sm lg:col-span-3">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Banknote className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                      {t("waste.analytics.trend")}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <MiniBarChart
                      ariaLabel={t("waste.analytics.trendAria")}
                      barClassName="bg-gradient-to-t from-rose-600/80 to-orange-400"
                      data={analytics.series.map((d) => ({
                        label: d.label,
                        value: d.cost,
                        hint: t("waste.analytics.chartHint", {
                          label: d.label,
                          cost: money(d.cost),
                          servings: formatNumber(round1(d.servings), lang),
                        }),
                      }))}
                      formatValue={(v) => money(v, { compact: true })}
                    />
                  </CardContent>
                </Card>

                <Card className="border-border/80 shadow-sm lg:col-span-2">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">{t("waste.analytics.byReason")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {analytics.byReason.filter((r) => r.cost > 0).length === 0 ? (
                      <p className="py-8 text-center text-sm text-muted-foreground">
                        {t("waste.analytics.empty")}
                      </p>
                    ) : (
                      <DonutChart
                        ariaLabel={t("waste.analytics.byReason")}
                        centerLabel={t("waste.analytics.totalShort")}
                        centerValue={money(kpis.totalCost, { compact: true })}
                        data={analytics.byReason
                          .filter((r) => r.cost > 0)
                          .map((r) => ({
                            label: t(WASTE_REASON_KEYS[r.reason]),
                            value: r.cost,
                            color: WASTE_REASON_COLORS[r.reason],
                          }))}
                        formatValue={(v) => money(v, { compact: true })}
                      />
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* ── Shift bars + top wasted items ─────────────────────────── */}
              <div className="grid gap-4 lg:grid-cols-5">
                <Card className="border-border/80 shadow-sm lg:col-span-2">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">{t("waste.analytics.byShift")}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <MiniBarChart
                      ariaLabel={t("waste.analytics.shiftAria")}
                      barClassName="bg-gradient-to-t from-teal-600/80 to-teal-400"
                      className="gap-6 sm:gap-10"
                      data={analytics.byShift.map((s) => ({
                        label: t(WASTE_SHIFT_KEYS[s.shift]),
                        value: s.cost,
                      }))}
                      formatValue={(v) => money(v, { compact: true })}
                    />
                  </CardContent>
                </Card>

                <Card className="border-border/80 shadow-sm lg:col-span-3">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">{t("waste.analytics.topItems")}</CardTitle>
                  </CardHeader>
                  <CardContent className="p-0">
                    {analytics.byItem.length === 0 ? (
                      <p className="px-6 py-8 text-center text-sm text-muted-foreground">
                        {t("waste.analytics.empty")}
                      </p>
                    ) : (
                      <div className="custom-scrollbar max-h-72 overflow-auto">
                        <table className="w-full min-w-72 text-sm">
                          <thead className="sticky top-0 z-10 bg-card">
                            <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                              <th scope="col" className="px-4 py-3 text-start font-medium sm:ps-6">
                                {t("waste.analytics.colItem")}
                              </th>
                              <th scope="col" className="px-4 py-3 text-end font-medium">
                                {t("waste.analytics.colCount")}
                              </th>
                              <th scope="col" className="px-4 py-3 text-end font-medium">
                                {t("waste.analytics.colServings")}
                              </th>
                              <th scope="col" className="px-4 py-3 text-end font-medium sm:pe-6">
                                {t("waste.analytics.colCost")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {analytics.byItem.map((item) => (
                              <tr
                                key={`${item.menuItemId ?? item.name}`}
                                className="border-b transition-colors last:border-0 hover:bg-muted/40"
                              >
                                <td className="max-w-40 truncate px-4 py-3 font-medium sm:ps-6">
                                  {item.name}
                                </td>
                                <td className="px-4 py-3 text-end tabular-nums text-muted-foreground">
                                  {formatNumber(item.count, lang)}
                                </td>
                                <td className="px-4 py-3 text-end tabular-nums text-muted-foreground">
                                  {formatNumber(round1(item.servings), lang)}
                                </td>
                                <td className="whitespace-nowrap px-4 py-3 text-end font-semibold tabular-nums text-destructive sm:pe-6">
                                  {money(item.cost)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* ── Ingredient loss breakdown (recipe-standard analysis) ──── */}
              <Card className="border-primary/40 shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Carrot className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                    {t("waste.analytics.ingredientLoss")}
                  </CardTitle>
                  <CardDescription>{t("waste.analytics.ingredientLossSub")}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {analytics.byIngredient.length === 0 ? (
                    <p className="px-6 py-8 text-center text-sm text-muted-foreground">
                      {t("waste.analytics.empty")}
                    </p>
                  ) : (
                    <div className="custom-scrollbar max-h-96 overflow-auto">
                      <table className="w-full min-w-72 text-sm">
                        <thead className="sticky top-0 z-10 bg-card">
                          <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                            <th scope="col" className="px-4 py-3 text-start font-medium sm:ps-6">
                              {t("waste.analytics.colIngredient")}
                            </th>
                            <th scope="col" className="px-4 py-3 text-end font-medium">
                              {t("waste.analytics.colQty")}
                            </th>
                            <th scope="col" className="px-4 py-3 text-end font-medium sm:pe-6">
                              {t("waste.analytics.colCost")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {analytics.byIngredient.map((row) => (
                            <tr
                              key={row.ingredientId ?? row.name}
                              className="border-b transition-colors last:border-0 hover:bg-muted/40"
                            >
                              <td className="max-w-44 truncate px-4 py-3 font-medium sm:ps-6">
                                {pick(row, "name")}
                              </td>
                              <td
                                className="whitespace-nowrap px-4 py-3 text-end tabular-nums text-muted-foreground"
                                dir="ltr"
                              >
                                {formatNumber(round1(row.qty), lang)} {row.unit}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 text-end font-semibold tabular-nums text-destructive sm:pe-6">
                                {money(row.cost)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------ tab 3: prep plan ------------------------------ */

function PrepTab({
  data,
  loading,
  error,
  onRetry,
  refresh,
  setData,
  currency,
  canManage,
}: {
  data: PrepListResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  refresh: () => void;
  setData: (data: PrepListResponse | null) => void;
  currency: string;
  canManage: boolean;
}) {
  const { t, lang, pick } = useI18n();
  const [running, setRunning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const pending = data?.pending ?? [];
  const history = data?.history ?? [];

  async function runAnalysis() {
    if (running) return;
    setRunning(true);
    const res = await apiPost<PrepRunResponse>("/api/tenant/waste/prep");
    setRunning(false);
    if (res.ok) {
      toast.success(
        (res.data?.generated ?? 0) > 0
          ? t("waste.prep.generated", { count: res.data?.generated ?? 0 })
          : t("waste.prep.generatedNone")
      );
      refresh();
    } else {
      toast.error(res.error ?? t("waste.loadError"));
    }
  }

  async function decide(id: string, status: "ACCEPTED" | "DISMISSED") {
    if (busyId) return;
    setBusyId(id);
    const res = await apiPatch<{ suggestion: PrepAdjustmentDTO }>(
      `/api/tenant/waste/prep/${id}`,
      { status }
    );
    setBusyId(null);
    if (res.ok && res.data && data) {
      setData({
        pending: data.pending.filter((p) => p.id !== id),
        history: [res.data.suggestion, ...data.history],
      });
      toast.success(status === "ACCEPTED" ? t("waste.prep.accepted") : t("waste.prep.dismissed"));
    } else {
      toast.error(res.error ?? t("waste.loadError"));
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
          <div>
            <CardTitle className="text-base">{t("waste.prep.title")}</CardTitle>
            <CardDescription>{t("waste.prep.subtitle")}</CardDescription>
          </div>
          {canManage ? (
            <Button size="sm" className="gap-1.5" onClick={runAnalysis} disabled={running}>
              {running ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              {running ? t("waste.prep.running") : t("waste.prep.run")}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          {error ? <div className="p-4 sm:p-6"><TabError message={error} onRetry={onRetry} /></div> : null}
          {loading && !data ? (
            <ListSkeleton rows={3} />
          ) : !error && pending.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <PackageOpen className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm font-medium">{t("waste.prep.empty")}</p>
              <p className="max-w-md text-xs text-muted-foreground">{t("waste.prep.emptyHint")}</p>
            </div>
          ) : !error && pending.length > 0 ? (
            <ul className="divide-y">
              {pending.map((adj) => (
                <li key={adj.id} className="px-4 py-4 sm:px-6">
                  <PrepCard
                    adj={adj}
                    busy={busyId === adj.id}
                    canManage={canManage}
                    currency={currency}
                    onAccept={() => void decide(adj.id, "ACCEPTED")}
                    onDismiss={() => void decide(adj.id, "DISMISSED")}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {/* ── Decision history ─────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("waste.prep.history")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {history.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {t("waste.prep.historyEmpty")}
            </p>
          ) : (
            <ul className="custom-scrollbar max-h-96 divide-y overflow-y-auto">
              {history.map((adj) => (
                <li
                  key={adj.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="max-w-44 truncate text-sm font-medium">
                      {pick({ name: adj.itemName, nameAr: adj.nameAr, nameFr: adj.nameFr }, "name")}
                    </p>
                    <Badge
                      variant="outline"
                      className={cn(
                        "shrink-0 font-medium",
                        adj.status === "ACCEPTED"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-border bg-muted text-muted-foreground"
                      )}
                    >
                      {t(adj.status === "ACCEPTED" ? "waste.prep.statusAccepted" : "waste.prep.statusDismissed")}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="tabular-nums" dir="ltr">
                      {formatNumber(adj.currentPrep, lang)} → {formatNumber(adj.suggestedPrep, lang)}
                    </span>
                    <span>{formatRelative(adj.createdAt, lang)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function PrepCard({
  adj,
  busy,
  canManage,
  currency,
  onAccept,
  onDismiss,
}: {
  adj: PrepAdjustmentDTO;
  busy: boolean;
  canManage: boolean;
  currency: string;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const { t, lang, pick, isRTL } = useI18n();
  const [factorsOpen, setFactorsOpen] = useState(false);
  const money = (value: number) => formatMoney(value, currency, lang);
  const sign = adj.delta < 0 ? "−" : adj.delta > 0 ? "+" : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold">
            {pick({ name: adj.itemName, nameAr: adj.nameAr, nameFr: adj.nameFr }, "name")}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tabular-nums">
            <span>{formatNumber(adj.currentPrep, lang)}</span>
            <ArrowRight
              className={cn("h-5 w-5 text-muted-foreground", isRTL && "rotate-180")}
              aria-hidden="true"
            />
            <span>{formatNumber(adj.suggestedPrep, lang)}</span>
            <span className="text-xs font-normal text-muted-foreground">
              {t("waste.prep.perDay")}
            </span>
          </div>
        </div>
        <Badge
          variant="outline"
          className="shrink-0 border-amber-500/30 bg-amber-500/10 font-medium tabular-nums text-amber-700 dark:text-amber-400"
          dir="ltr"
        >
          {t("waste.prep.delta", {
            count: `${sign}${formatNumber(Math.abs(adj.delta), lang)}`,
          })}
        </Badge>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <span className="font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
          {t("waste.prep.saving", { amount: money(adj.dailySaving) })}
        </span>
        <span className="text-muted-foreground">
          {t("waste.prep.confidence")}{" "}
          <span className="font-semibold tabular-nums text-foreground">
            {formatNumber(Math.round(adj.confidence * 100), lang)} %
          </span>
        </span>
      </div>
      <Progress
        value={Math.round(adj.confidence * 100)}
        aria-label={t("waste.prep.confidence")}
      />

      <Collapsible open={factorsOpen} onOpenChange={setFactorsOpen}>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5 text-muted-foreground"
          >
            <ChevronDown
              className={cn("h-4 w-4 transition-transform", factorsOpen && "rotate-180")}
              aria-hidden="true"
            />
            {t("waste.prep.factors")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="mt-2 grid gap-2 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <span className="tabular-nums">
              {t("waste.prep.factorSold", { qty: formatNumber(round1(adj.soldQty), lang) })}
            </span>
            <span className="tabular-nums">
              {t("waste.prep.factorWaste", { qty: formatNumber(round1(adj.wasteQty), lang) })}
            </span>
            <span className="tabular-nums">
              {t("waste.prep.factorOverPrep", {
                qty: formatNumber(round1(adj.overPrepWasteQty), lang),
              })}
            </span>
            <span className="tabular-nums">
              {t("waste.prep.factorWindow", { count: adj.windowDays })}
            </span>
            <span className="tabular-nums">
              {t("waste.prep.factorDemand", { qty: formatNumber(round1(adj.demandAvg), lang) })}
            </span>
          </div>
        </CollapsibleContent>
      </Collapsible>

      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
            disabled={busy}
            onClick={onAccept}
          >
            <Check className="h-4 w-4" aria-hidden="true" /> {t("waste.prep.accept")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="gap-1.5 text-muted-foreground"
            disabled={busy}
            onClick={onDismiss}
          >
            <X className="h-4 w-4" aria-hidden="true" /> {t("waste.prep.dismiss")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------ tab 4: surplus specials ------------------------------ */

function SpecialsTab({
  data,
  loading,
  error,
  onRetry,
  refresh,
  setData,
  currency,
  canManage,
  ingredients,
}: {
  data: SpecialsListResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  refresh: () => void;
  setData: (data: SpecialsListResponse | null) => void;
  currency: string;
  canManage: boolean;
  ingredients: WasteContextIngredient[];
}) {
  const { t, lang, pick } = useI18n();
  const [generating, setGenerating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const money = (value: number) => formatMoney(value, currency, lang);
  const pending = data?.pending ?? [];
  const history = data?.history ?? [];

  async function generate() {
    if (generating) return;
    setGenerating(true);
    // SLOW call — the LLM names the specials; can take 5-15 s.
    const res = await apiPost<SpecialsRunResponse>("/api/tenant/waste/specials");
    setGenerating(false);
    if (res.ok) {
      toast.success(
        (res.data?.generated ?? 0) > 0
          ? t("waste.specials.generated", { count: res.data?.generated ?? 0 })
          : t("waste.specials.generatedNone")
      );
      refresh();
    } else {
      toast.error(res.error ?? t("waste.loadError"));
    }
  }

  async function act(sp: SpecialSuggestionDTO, action: "PUBLISH" | "DISMISS") {
    if (busyId) return;
    setBusyId(sp.id);
    const res = await apiPatch<SpecialsActionResponse>(`/api/tenant/waste/specials/${sp.id}`, {
      action,
    });
    setBusyId(null);
    if (res.ok && data) {
      if (action === "PUBLISH") toast.success(t("waste.specials.published"));
      else toast.success(t("waste.specials.dismissed"));
      setData({
        pending: data.pending.filter((p) => p.id !== sp.id),
        history: [
          {
            ...sp,
            status: action === "PUBLISH" ? "PUBLISHED" : "DISMISSED",
            publishedMenuItemId:
              action === "PUBLISH" ? (res.data?.menuItemId ?? sp.publishedMenuItemId) : sp.publishedMenuItemId,
          },
          ...data.history,
        ],
      });
    } else {
      toast.error(res.error ?? t("waste.loadError"));
    }
  }

  return (
    <div className="space-y-4">
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
              {t("waste.specials.title")}
            </CardTitle>
            <CardDescription>{t("waste.specials.subtitle")}</CardDescription>
          </div>
          {canManage ? (
            <div className="flex flex-col items-end gap-1.5">
              <Button size="sm" className="gap-1.5" onClick={generate} disabled={generating}>
                {generating ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                {t("waste.specials.generate")}
              </Button>
              {generating ? (
                <p className="text-xs text-muted-foreground">{t("waste.specials.generating")}</p>
              ) : null}
            </div>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          {error ? (
            <div className="p-4 sm:p-6">
              <TabError message={error} onRetry={onRetry} />
            </div>
          ) : loading && !data ? (
            <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-2">
              <Skeleton className="h-72 w-full" />
              <Skeleton className="h-72 w-full" />
            </div>
          ) : pending.length === 0 && !error ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <PackageOpen className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm font-medium">{t("waste.specials.empty")}</p>
              <p className="max-w-md text-xs text-muted-foreground">
                {t("waste.specials.emptyHint")}
              </p>
            </div>
          ) : !error ? (
            <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-2">
              {pending.map((sp) => (
                <SpecialCard
                  key={sp.id}
                  sp={sp}
                  busy={busyId === sp.id}
                  canManage={canManage}
                  ingredients={ingredients}
                  currency={currency}
                  onPublish={() => void act(sp, "PUBLISH")}
                  onDismiss={() => void act(sp, "DISMISS")}
                />
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* ── Specials history ─────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("waste.specials.history")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {history.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              {t("waste.specials.historyEmpty")}
            </p>
          ) : (
            <ul className="custom-scrollbar max-h-96 divide-y overflow-y-auto">
              {history.map((sp) => (
                <li
                  key={sp.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="max-w-52 truncate text-sm font-medium">{pick(sp, "name")}</p>
                    <Badge
                      variant="outline"
                      className={cn(
                        "shrink-0 font-medium",
                        sp.status === "PUBLISHED"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-border bg-muted text-muted-foreground"
                      )}
                    >
                      {t(
                        sp.status === "PUBLISHED"
                          ? "waste.specials.statusPublished"
                          : "waste.specials.statusDismissed"
                      )}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="font-semibold tabular-nums text-foreground">
                      {money(sp.suggestedPrice)}
                    </span>
                    <span>{formatRelative(sp.createdAt, lang)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SpecialCard({
  sp,
  busy,
  canManage,
  ingredients,
  currency,
  onPublish,
  onDismiss,
}: {
  sp: SpecialSuggestionDTO;
  busy: boolean;
  canManage: boolean;
  ingredients: WasteContextIngredient[];
  currency: string;
  onPublish: () => void;
  onDismiss: () => void;
}) {
  const { t, lang, pick } = useI18n();
  const [compositionOpen, setCompositionOpen] = useState(false);
  const money = (value: number) => formatMoney(value, currency, lang);
  const surplusUnit = ingredients.find((i) => i.id === sp.surplusIngredientId)?.unit ?? "";

  return (
    <Card className="overflow-hidden border-border/80 shadow-sm">
      {/* Menu-entry header */}
      <div className="border-b bg-gradient-to-br from-primary/10 via-primary/5 to-transparent p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-lg font-bold leading-snug">{pick(sp, "name")}</p>
          <Badge
            variant="outline"
            className={cn(
              "shrink-0 font-medium",
              sp.source === "AI"
                ? "border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-400"
                : "border-border bg-muted text-muted-foreground"
            )}
          >
            {t(sp.source === "AI" ? "waste.specials.sourceAI" : "waste.specials.sourceRule")}
          </Badge>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{pick(sp, "description")}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Badge variant="secondary">
            {t("waste.specials.basedOn", { name: sp.baseItemName })}
          </Badge>
          <Badge
            variant="outline"
            className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
          >
            {t("waste.specials.usesSurplus", {
              qty: formatNumber(round1(sp.surplusQty), lang),
              unit: surplusUnit ? ` ${surplusUnit}` : "",
              name: sp.surplusIngredientName,
            })}
          </Badge>
          <Badge
            variant="outline"
            className="border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-400"
          >
            {t("waste.specials.servingsFromSurplus", {
              count: formatNumber(sp.servingsFromSurplus, lang),
            })}
          </Badge>
        </div>
      </div>

      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-muted-foreground">
              {t("waste.specials.price")}
            </p>
            <p className="text-3xl font-bold tabular-nums">{money(sp.suggestedPrice)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("waste.specials.cost")}:{" "}
              <span className="tabular-nums">{money(sp.estimatedCost)}</span>
            </p>
          </div>
          <div className="space-y-1 text-end text-sm">
            <p className="font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
              {t("waste.specials.recovery", { amount: money(sp.potentialRecovery) })}
            </p>
            <p className="tabular-nums text-muted-foreground">
              {t("waste.specials.margin", {
                pct: formatNumber(Math.round(sp.marginPct), lang),
              })}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("waste.specials.confidence")}</span>
            <span className="font-semibold tabular-nums text-foreground">
              {formatNumber(Math.round(sp.confidence * 100), lang)} %
            </span>
          </div>
          <Progress
            value={Math.round(sp.confidence * 100)}
            aria-label={t("waste.specials.confidence")}
          />
        </div>

        <Collapsible open={compositionOpen} onOpenChange={setCompositionOpen}>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground"
            >
              <ChevronDown
                className={cn("h-4 w-4 transition-transform", compositionOpen && "rotate-180")}
                aria-hidden="true"
              />
              {t("waste.specials.composition")}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-2 overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-3 py-2 text-start font-medium">
                      {t("waste.specials.colIngredient")}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t("waste.specials.colQty")}
                    </th>
                    <th scope="col" className="px-3 py-2 text-end font-medium">
                      {t("waste.specials.colCost")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sp.composition.map((line) => (
                    <tr key={line.ingredientId} className="border-b last:border-0">
                      <td className="px-3 py-2">{line.name}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums" dir="ltr">
                        {formatNumber(round1(line.qty), lang)} {line.unit}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">
                        {money(line.cost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CollapsibleContent>
        </Collapsible>

        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" disabled={busy} onClick={onPublish}>
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Megaphone className="h-4 w-4" aria-hidden="true" />
              )}
              {busy ? t("waste.specials.publishing") : t("waste.specials.publish")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5 text-muted-foreground"
              disabled={busy}
              onClick={onDismiss}
            >
              <X className="h-4 w-4" aria-hidden="true" /> {t("waste.specials.dismiss")}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
