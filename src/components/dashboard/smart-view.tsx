"use client";

// Phase 4 Smart Module — two cooperating engines on one screen:
//
//   • Demand Forecast  — run the prediction engine (weather + calendar events
//     + per-item day-level factors with a confidence score), drill into the
//     7-day item table, follow the ingredient prep plan and read AI narrative
//     insights.
//   • Dynamic Pricing  — schedule-scoped pricing rules with a minimum-margin
//     guardrail, a live effective-price board (what QR guests pay right now)
//     and the full price-adjustment audit log.
//
// All endpoints are tenant-scoped under /api/tenant/smart/* and gated by the
// smart:read / smart:write permissions server-side; the sidebar only shows
// this view to roles that can read it.

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BrainCircuit,
  CalendarDays,
  ChevronDown,
  Cloud,
  CloudLightning,
  CloudRain,
  CloudSun,
  Coffee,
  Gauge,
  History,
  Info,
  ListChecks,
  Loader2,
  PackageOpen,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Sun,
  Trash2,
  Wind,
} from "lucide-react";
import { toast } from "sonner";
import type { LucideIcon } from "lucide-react";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { RefreshButton } from "@/components/shared/refresh-button";
import { StatCard, StatCardSkeleton } from "@/components/shared/stat-card";
import { todayStr } from "@/components/shared/range-picker";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { useI18n, type Lang } from "@/lib/i18n";
import { formatDate, formatMoney, formatNumber, formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  PRICING_SCOPES,
  PRICING_TRIGGERS,
  WEATHER_CONDITIONS,
  type CalendarEventDTO,
  type CategoryDTO,
  type ForecastDayDTO,
  type PricingRuleDTO,
  type PricingScope,
  type PricingTrigger,
  type SmartForecastResponse,
  type SmartInsightResponse,
  type SmartPricingResponse,
  type WeatherCondition,
  type WeatherDayDTO,
} from "@/lib/types";

/* ------------------------------ helpers ------------------------------ */

const DOW_COUNT = 7; // 0 = Sunday … 6 = Saturday (JS getDay order)

const WEATHER_ICONS: Record<WeatherCondition, LucideIcon> = {
  SUNNY: Sun,
  PARTLY_CLOUDY: CloudSun,
  CLOUDY: Cloud,
  RAINY: CloudRain,
  STORM: CloudLightning,
  WINDY: Wind,
};

const TRIGGER_STYLES: Record<PricingTrigger, string> = {
  PEAK_HOURS: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  LOW_DEMAND: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  SCHEDULE: "border-border bg-muted text-muted-foreground",
};

/** 2023-01-01 was a Sunday — stable reference week for weekday labels. */
function weekdayLabel(dow: number, locale: string, style: "short" | "narrow" = "short"): string {
  return new Date(2023, 0, 1 + dow).toLocaleDateString(locale, { weekday: style });
}

/** "Wed, Jan 3" style label for a YYYY-MM-DD day (noon-anchored, no TZ drift). */
function dayLabel(date: string, locale: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function minutesToHHMM(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** "+5 %" / "−15 %" — callers wrap in dir="ltr" so the sign stays put in RTL. */
function signedPct(value: number, lang: Lang): string {
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  return `${sign}${formatNumber(Math.abs(value), lang)} %`;
}

function confidenceTier(value: number): "high" | "medium" | "low" {
  return value >= 0.75 ? "high" : value >= 0.5 ? "medium" : "low";
}

/** Rounded confidence % badge with an sr-only tier label (emerald / amber / red). */
function ConfidenceBadge({ value }: { value: number }) {
  const { t, lang } = useI18n();
  const tier = confidenceTier(value);
  return (
    <Badge
      className={cn(
        "font-medium tabular-nums",
        tier === "high" && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
        tier === "medium" && "bg-amber-500/15 text-amber-600 dark:text-amber-400",
        tier === "low" && "bg-red-500/15 text-red-600 dark:text-red-400"
      )}
      dir="ltr"
    >
      <span className="sr-only">
        {tier === "high"
          ? t("smart.forecast.confidenceHigh")
          : tier === "medium"
            ? t("smart.forecast.confidenceMedium")
            : t("smart.forecast.confidenceLow")}
      </span>
      {formatNumber(Math.round(value * 100), lang)} %
    </Badge>
  );
}

/* ------------------------------ view ------------------------------ */

export function SmartView() {
  const { t } = useI18n();

  // Both tabs' data lives here so the header RefreshButton can refresh
  // everything at once; each tab receives its slice + refresh handles.
  const forecast = useApiData<SmartForecastResponse>(
    "/api/tenant/smart/forecast",
    t("smart.loadError")
  );
  const pricing = useApiData<SmartPricingResponse>("/api/tenant/smart/pricing", t("smart.loadError"));
  const weather = useApiData<{ days: WeatherDayDTO[] }>("/api/tenant/smart/weather", t("smart.loadError"));
  const events = useApiData<{ events: CalendarEventDTO[] }>("/api/tenant/smart/events", t("smart.loadError"));

  const anyRefreshing =
    forecast.refreshing || pricing.refreshing || weather.refreshing || events.refreshing;
  const firstError =
    forecast.error ?? pricing.error ?? weather.error ?? events.error ?? null;

  function refreshAll() {
    void forecast.refresh();
    void pricing.refresh();
    void weather.refresh();
    void events.refresh();
  }

  return (
    <section aria-labelledby="smart-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="smart-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <BrainCircuit className="h-6 w-6 text-primary" aria-hidden="true" /> {t("smart.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("smart.subtitle")}</p>
        </div>
        <RefreshButton onClick={refreshAll} loading={anyRefreshing} />
      </div>

      {firstError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{firstError}</span>
            <Button variant="outline" size="sm" onClick={refreshAll}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Tabs defaultValue="forecast" className="gap-4">
        <TabsList>
          <TabsTrigger value="forecast">{t("smart.tab.forecast")}</TabsTrigger>
          <TabsTrigger value="pricing">{t("smart.tab.pricing")}</TabsTrigger>
        </TabsList>

        <TabsContent value="forecast">
          {forecast.loading && !forecast.data ? (
            <ForecastSkeleton />
          ) : forecast.data ? (
            <ForecastTab
              data={forecast.data}
              weatherDays={weather.data?.days ?? []}
              events={events.data?.events ?? []}
              applyForecast={forecast.setData}
              refreshForecast={forecast.refresh}
              refreshWeather={weather.refresh}
              refreshEvents={events.refresh}
            />
          ) : null}
        </TabsContent>

        <TabsContent value="pricing">
          {pricing.loading && !pricing.data ? (
            <PricingSkeleton />
          ) : pricing.data ? (
            <PricingTab data={pricing.data} refreshPricing={pricing.refresh} />
          ) : null}
        </TabsContent>
      </Tabs>
    </section>
  );
}

function ForecastSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <StatCardSkeleton key={i} />
        ))}
      </div>
      <Skeleton className="h-44 w-full" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}

function PricingSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-80 w-full" />
    </div>
  );
}

/* ------------------------------ forecast tab ------------------------------ */

interface ForecastTabProps {
  data: SmartForecastResponse;
  weatherDays: WeatherDayDTO[];
  events: CalendarEventDTO[];
  applyForecast: (data: SmartForecastResponse) => void;
  refreshForecast: () => Promise<void>;
  refreshWeather: () => Promise<void>;
  refreshEvents: () => Promise<void>;
}

function ForecastTab({
  data,
  weatherDays,
  events,
  applyForecast,
  refreshForecast,
  refreshWeather,
  refreshEvents,
}: ForecastTabProps) {
  const { t, lang, pick, locale } = useI18n();

  const [running, setRunning] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [prepDayIdx, setPrepDayIdx] = useState(0);
  const [weatherEditing, setWeatherEditing] = useState<WeatherDayDTO | null>(null);
  const [weatherForm, setWeatherForm] = useState<WeatherFormState>(EMPTY_WEATHER_FORM);
  const [eventDialog, setEventDialog] = useState<
    { mode: "add" } | { mode: "edit"; event: CalendarEventDTO } | null
  >(null);
  const [eventForm, setEventForm] = useState<EventFormState>(EMPTY_EVENT_FORM);
  const [insight, setInsight] = useState<SmartInsightResponse | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);

  const run = data.run;

  const sortedItems = useMemo(() => {
    if (!run) return [];
    return [...run.items].sort(
      (a, b) => (b.perDay[0]?.predictedDemand ?? 0) - (a.perDay[0]?.predictedDemand ?? 0)
    );
  }, [run]);

  const weatherByDate = useMemo(() => new Map(weatherDays.map((d) => [d.date, d])), [weatherDays]);

  const predictedTomorrow = useMemo(
    () => (run?.items ?? []).reduce((sum, item) => sum + (item.perDay[0]?.predictedDemand ?? 0), 0),
    [run]
  );
  const shortageCount =
    run?.prepByDay[0]?.ingredients.filter((row) => row.shortfall > 0).length ?? 0;

  async function runForecast() {
    if (running) return;
    setRunning(true);
    const res = await apiPost<SmartForecastResponse>("/api/tenant/smart/forecast");
    setRunning(false);
    if (res.ok && res.data) {
      applyForecast(res.data);
      toast.success(t("smart.forecast.ran", { days: res.data.run?.horizonDays ?? 0 }));
    } else {
      toast.error(res.error ?? t("smart.runError"));
    }
  }

  function openWeatherOverride(day: ForecastDayDTO) {
    // Prefer the freshest override data over the run snapshot.
    const target: WeatherDayDTO =
      weatherByDate.get(day.date) ?? {
        date: day.date,
        condition: day.condition,
        tempHigh: day.tempHigh,
        tempLow: day.tempLow,
        source: day.weatherSource,
      };
    setWeatherEditing(target);
    setWeatherForm({
      condition: target.condition,
      tempHigh: String(target.tempHigh),
      tempLow: String(target.tempLow),
    });
  }

  function openAddEvent() {
    setEventForm({ ...EMPTY_EVENT_FORM, date: todayStr() });
    setEventDialog({ mode: "add" });
  }

  function openEditEvent(event: CalendarEventDTO) {
    setEventForm({
      title: event.title,
      date: event.date,
      impact: String(event.impactFactor),
      notes: event.notes ?? "",
    });
    setEventDialog({ mode: "edit", event });
  }

  async function deleteEvent(event: CalendarEventDTO) {
    const res = await apiDelete(`/api/tenant/smart/events/${event.id}`);
    if (res.ok) {
      toast.success(t("smart.events.deleted"));
      void refreshEvents();
      void refreshForecast(); // event changes shape the next forecast run
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  async function generateInsights() {
    if (insightsLoading) return;
    setInsightsLoading(true);
    const res = await apiPost<SmartInsightResponse>("/api/tenant/smart/insights", { lang });
    setInsightsLoading(false);
    if (res.ok && res.data) {
      setInsight(res.data);
    } else {
      toast.error(res.error ?? t("smart.insights.error"));
    }
  }

  const runButton = (
    <Button onClick={() => void runForecast()} disabled={running} className="gap-2">
      {running ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Play className="h-4 w-4" aria-hidden="true" />
      )}
      {running ? t("smart.forecast.running") : t("smart.forecast.run")}
    </Button>
  );

  // No forecast yet — an inviting empty state instead of a wall of zeros.
  if (!data.hasRun || !run) {
    return (
      <Card className="border-border/80 shadow-sm">
        <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <BrainCircuit className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="text-base font-semibold">{t("smart.forecast.emptyTitle")}</h3>
          <p className="max-w-md text-sm text-muted-foreground">{t("smart.forecast.emptyDesc")}</p>
          {runButton}
        </CardContent>
      </Card>
    );
  }

  const prepIdx = Math.min(prepDayIdx, run.prepByDay.length - 1);
  const prepDay = run.prepByDay.length > 0 ? run.prepByDay[prepIdx] : null;
  const prepIsEmpty =
    !prepDay || prepDay.ingredients.length === 0 || prepDay.ingredients.every((r) => r.neededQty === 0);

  return (
    <div className="space-y-4">
      {/* ── Run bar ────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {runButton}
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>
            {t("smart.forecast.horizon")}:{" "}
            <span className="font-medium text-foreground">
              {t("smart.forecast.daysUnit", { count: run.horizonDays })}
            </span>
          </span>
          <span>
            {t("smart.forecast.dataWindow")}:{" "}
            <span className="font-medium text-foreground">
              {t("smart.forecast.daysUnit", { count: run.dataWindowDays })}
            </span>
          </span>
        </p>
      </div>

      {/* ── KPI row ────────────────────────────────────────────────────── */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Gauge}
          label={t("smart.forecast.avgConfidence")}
          value={`${formatNumber(Math.round(run.avgConfidence * 100), lang)} %`}
        />
        <StatCard
          icon={Coffee}
          label={t("smart.forecast.predictedTomorrow")}
          value={formatNumber(round1(predictedTomorrow), lang)}
        />
        <StatCard
          icon={ListChecks}
          label={t("smart.forecast.itemsForecast")}
          value={formatNumber(run.items.length, lang)}
        />
        <StatCard
          icon={PackageOpen}
          label={t("smart.forecast.shortages")}
          value={formatNumber(shortageCount, lang)}
        />
      </div>

      {/* ── Weather strip ──────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CloudSun className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("smart.weather.title")}
          </CardTitle>
          <CardDescription>{t("smart.weather.subtitle")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="custom-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1" role="list">
            {run.days.map((day) => {
              const ConditionIcon = WEATHER_ICONS[day.condition];
              const isManual = day.weatherSource === "MANUAL";
              const label = dayLabel(day.date, locale);
              return (
                <div
                  key={day.date}
                  role="listitem"
                  className="flex w-36 shrink-0 flex-col gap-2 rounded-xl border bg-card p-3"
                >
                  <p className="text-xs font-medium text-muted-foreground">{label}</p>
                  <div className="flex items-center gap-2">
                    <ConditionIcon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate text-xs">{t(`weather.cond.${day.condition}`)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs tabular-nums" dir="ltr">
                    <span className="flex items-center gap-0.5">
                      <ArrowUp className="h-3 w-3 text-orange-500" aria-hidden="true" />
                      {formatNumber(day.tempHigh, lang)}°
                    </span>
                    <span className="flex items-center gap-0.5">
                      <ArrowDown className="h-3 w-3 text-teal-500" aria-hidden="true" />
                      {formatNumber(day.tempLow, lang)}°
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <Badge
                      variant="outline"
                      className={cn(
                        "px-1.5 text-[10px]",
                        isManual
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          : "border-border bg-muted text-muted-foreground"
                      )}
                    >
                      {isManual ? t("smart.weather.manual") : t("smart.weather.simulated")}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      onClick={() => openWeatherOverride(day)}
                      aria-label={`${t("smart.weather.edit")} — ${label}`}
                      title={t("smart.weather.edit")}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* ── Calendar events ────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("smart.events.title")}
          </CardTitle>
          <Button size="sm" className="gap-1.5" onClick={openAddEvent}>
            <Plus className="h-4 w-4" aria-hidden="true" /> {t("smart.events.add")}
          </Button>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("smart.events.none")}</p>
          ) : (
            <ul className="custom-scrollbar max-h-96 divide-y overflow-y-auto">
              {events.map((event) => (
                <li
                  key={event.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium" title={event.title}>
                      {event.title}
                    </p>
                    <p className="truncate text-xs text-muted-foreground" title={event.notes ?? undefined}>
                      {formatDate(`${event.date}T12:00:00`, lang)}
                      {event.notes ? (
                        <span className="mx-1.5" aria-hidden="true">
                          ·
                        </span>
                      ) : null}
                      {event.notes ?? ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge
                      variant="outline"
                      dir="ltr"
                      className="border-primary/30 bg-primary/10 font-medium tabular-nums text-primary"
                    >
                      ×{formatNumber(event.impactFactor, lang)}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      onClick={() => openEditEvent(event)}
                      aria-label={`${t("common.edit")} — ${event.title}`}
                      title={t("common.edit")}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => void deleteEvent(event)}
                      aria-label={`${t("common.delete")} — ${event.title}`}
                      title={t("common.delete")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Forecast items table ───────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("smart.tab.forecast")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {sortedItems.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t("analytics.noData")}</p>
          ) : (
            <div className="custom-scrollbar relative max-h-[28rem] overflow-auto">
              <table className="w-full min-w-160 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                      {t("smart.forecast.colItem")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.forecast.colTomorrow")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.forecast.colTotal7")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.forecast.colConfidence")}
                    </th>
                    <th scope="col" className="w-12 px-4 py-3.5 text-end font-medium sm:pe-6">
                      <span className="sr-only">{t("common.actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedItems.map((item) => {
                    const tomorrow = item.perDay[0];
                    const expanded = expandedId === item.menuItemId;
                    const localized = pick(item, "name");
                    return (
                      <Fragment key={item.menuItemId}>
                        <tr
                          className={cn(
                            "border-b transition-colors last:border-0 hover:bg-muted/40",
                            expanded && "bg-muted/30"
                          )}
                        >
                          <td className="max-w-44 px-4 py-3 sm:ps-6">
                            <p className="flex items-center gap-1.5 truncate font-medium" title={localized}>
                              <span className="truncate">{localized}</span>
                              {!item.available ? (
                                <Badge
                                  variant="outline"
                                  className="border-border bg-muted px-1.5 text-[10px] text-muted-foreground"
                                >
                                  {t("common.hidden")}
                                </Badge>
                              ) : null}
                            </p>
                            {item.categoryName ? (
                              <p className="truncate text-xs text-muted-foreground">
                                {item.categoryName}
                              </p>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-end">
                            <span className="font-medium tabular-nums">
                              {formatNumber(round1(tomorrow?.predictedDemand ?? 0), lang)}
                            </span>
                            {tomorrow ? (
                              <span className="ms-1.5 inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                                {t("smart.forecast.colPrep")}:{" "}
                                <span className="tabular-nums">
                                  {formatNumber(round1(tomorrow.suggestedPrep), lang)}
                                </span>
                              </span>
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums">
                            {formatNumber(round1(item.totalPredicted), lang)}
                          </td>
                          <td className="px-4 py-3 text-end">
                            <ConfidenceBadge value={item.avgConfidence} />
                          </td>
                          <td className="px-4 py-3 text-end sm:pe-6">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => setExpandedId(expanded ? null : item.menuItemId)}
                              aria-expanded={expanded}
                              aria-controls={`factors-${item.menuItemId}`}
                              aria-label={`${t("smart.forecast.factors")} — ${localized}`}
                            >
                              <ChevronDown
                                className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")}
                                aria-hidden="true"
                              />
                            </Button>
                          </td>
                        </tr>
                        {expanded ? (
                          <tr id={`factors-${item.menuItemId}`} className="bg-muted/20">
                            <td colSpan={5} className="px-4 py-3 sm:px-6">
                              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                {t("smart.forecast.factors")}
                              </p>
                              <div>
                                {item.perDay.map((day) => {
                                  const factorChips = (
                                    [
                                      { key: "smart.forecast.factorDow", value: day.dowFactor },
                                      { key: "smart.forecast.factorWeather", value: day.weatherFactor },
                                      { key: "smart.forecast.factorEvent", value: day.eventFactor },
                                      { key: "smart.forecast.factorTrend", value: day.trendFactor },
                                    ] as const
                                  ).filter((f) => Math.abs(f.value - 1) > 0.05);
                                  return (
                                    <div
                                      key={day.date}
                                      className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border/60 py-2 text-xs first:pt-0 last:border-0 last:pb-0"
                                    >
                                      <span className="w-28 shrink-0 font-medium">
                                        {dayLabel(day.date, locale)}
                                      </span>
                                      <span className="text-muted-foreground">
                                        {t("smart.forecast.colTomorrow")}:{" "}
                                        <span className="font-medium tabular-nums text-foreground">
                                          {formatNumber(round1(day.predictedDemand), lang)}
                                        </span>
                                      </span>
                                      <span className="text-muted-foreground">
                                        {t("smart.forecast.colPrep")}:{" "}
                                        <span className="font-medium tabular-nums text-foreground">
                                          {formatNumber(round1(day.suggestedPrep), lang)}
                                        </span>
                                      </span>
                                      <span className="text-muted-foreground">
                                        {t("smart.forecast.colSurplus")}:{" "}
                                        <span className="font-medium tabular-nums text-foreground">
                                          {t("smart.forecast.surplusUnit", {
                                            count: formatNumber(round1(day.expectedSurplus), lang),
                                          })}
                                        </span>
                                      </span>
                                      <span className="text-muted-foreground">
                                        {t("smart.forecast.colConfidence")}:{" "}
                                        <span
                                          className="font-medium tabular-nums text-foreground"
                                          dir="ltr"
                                        >
                                          {formatNumber(Math.round(day.confidence * 100), lang)} %
                                        </span>
                                      </span>
                                      <span className="flex flex-wrap items-center gap-1.5">
                                        <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                                          {t("smart.forecast.factorBase")}:{" "}
                                          <span className="font-medium tabular-nums text-foreground">
                                            {formatNumber(round1(day.baseDemand), lang)}
                                          </span>
                                        </span>
                                        {factorChips.map((f) => (
                                          <span
                                            key={f.key}
                                            className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground"
                                          >
                                            {t(f.key)}{" "}
                                            <span
                                              className="font-medium tabular-nums text-foreground"
                                              dir="ltr"
                                            >
                                              ×{formatNumber(f.value, lang)}
                                            </span>
                                          </span>
                                        ))}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Prep plan + AI insights ────────────────────────────────────── */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="min-w-0 border-border/80 shadow-sm">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
            <CardTitle className="text-base">{t("smart.prep.title")}</CardTitle>
            {run.prepByDay.length > 0 ? (
              <div className="flex items-center gap-2">
                <Label htmlFor="prep-day" className="text-xs text-muted-foreground">
                  {t("smart.prep.day")}
                </Label>
                <Select
                  value={String(prepIdx)}
                  onValueChange={(v) => setPrepDayIdx(Number(v))}
                >
                  <SelectTrigger id="prep-day" className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {run.prepByDay.map((day, idx) => (
                      <SelectItem key={day.date} value={String(idx)}>
                        {dayLabel(day.date, locale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="p-0">
            {prepIsEmpty ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t("smart.prep.noRecipes")}
              </p>
            ) : (
              <div className="custom-scrollbar relative max-h-96 overflow-auto">
                <table className="w-full min-w-120 text-sm">
                  <thead className="sticky top-0 z-10 bg-card">
                    <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                      <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                        {t("common.name")}
                      </th>
                      <th scope="col" className="px-4 py-3.5 text-end font-medium">
                        {t("smart.prep.needed")}
                      </th>
                      <th scope="col" className="px-4 py-3.5 text-end font-medium">
                        {t("smart.prep.stock")}
                      </th>
                      <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                        {t("common.status")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {prepDay?.ingredients.map((row) => {
                      const short = row.shortfall > 0;
                      return (
                        <tr
                          key={row.ingredientId}
                          className="border-b transition-colors last:border-0 hover:bg-muted/40"
                        >
                          <td className="max-w-40 px-4 py-3 sm:ps-6">
                            <p
                              className="flex items-center gap-1.5 truncate font-medium"
                              title={pick(row, "name")}
                            >
                              {row.isLow ? (
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                                  aria-hidden="true"
                                />
                              ) : null}
                              <span className="truncate">{pick(row, "name")}</span>
                            </p>
                            <p className="text-xs text-muted-foreground" dir="ltr">
                              {row.unit}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums">
                            {formatNumber(round1(row.neededQty), lang)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums text-muted-foreground">
                            {formatNumber(round1(row.stockQty), lang)}
                          </td>
                          <td className="px-4 py-3 text-end sm:pe-6">
                            {short ? (
                              <Badge variant="destructive" className="font-medium">
                                {t("smart.prep.shortfall")}{" "}
                                <span dir="ltr" className="tabular-nums">
                                  {formatNumber(round1(row.shortfall), lang)} {row.unit}
                                </span>
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="border-emerald-500/30 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400"
                              >
                                {t("smart.prep.covered")}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0 border-border/80 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
              {t("smart.insights.title")}
            </CardTitle>
            <CardDescription>{t("smart.insights.desc")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button onClick={() => void generateInsights()} disabled={insightsLoading} className="gap-2">
              {insightsLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              {insightsLoading ? t("smart.insights.generating") : t("smart.insights.generate")}
            </Button>
            {insight ? (
              <div className="rounded-lg border bg-muted/30 p-4">
                <p className="whitespace-pre-wrap text-sm leading-relaxed">{insight.text}</p>
                <p className="mt-3 text-xs text-muted-foreground">
                  {t("smart.insights.model", { model: insight.model })}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {/* ── Run history ────────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("smart.history.title")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.history.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("smart.history.none")}</p>
          ) : (
            <ul className="custom-scrollbar max-h-96 space-y-2 overflow-y-auto">
              {data.history.map((entry) => (
                <li
                  key={entry.runId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm"
                >
                  <span className="text-muted-foreground">{formatRelative(entry.createdAt, lang)}</span>
                  <span className="flex items-center gap-2.5">
                    <span className="text-xs text-muted-foreground">
                      {t("smart.history.items", { count: entry.itemCount })}
                    </span>
                    <ConfidenceBadge value={entry.avgConfidence} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Dialogs ────────────────────────────────────────────────────── */}
      <WeatherOverrideDialog
        day={weatherEditing}
        form={weatherForm}
        setForm={setWeatherForm}
        onClose={() => setWeatherEditing(null)}
        onSaved={() => void refreshWeather()}
      />
      <EventDialog
        open={eventDialog !== null}
        editing={eventDialog?.mode === "edit" ? eventDialog.event : null}
        form={eventForm}
        setForm={setEventForm}
        onClose={() => setEventDialog(null)}
        onSaved={() => {
          void refreshEvents();
          void refreshForecast();
        }}
      />
    </div>
  );
}

/* ------------------------------ pricing tab ------------------------------ */

interface PricingTabProps {
  data: SmartPricingResponse;
  refreshPricing: () => Promise<void>;
}

function PricingTab({ data, refreshPricing }: PricingTabProps) {
  const { t, lang, pick, locale } = useI18n();
  const categories = useApiData<{ categories: CategoryDTO[] }>("/api/tenant/categories");

  const [ruleDialog, setRuleDialog] = useState<
    { mode: "add" } | { mode: "edit"; rule: PricingRuleDTO } | null
  >(null);
  const [ruleForm, setRuleForm] = useState<RuleFormState>(EMPTY_RULE_FORM);
  const [ruleDeleting, setRuleDeleting] = useState<PricingRuleDTO | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  function openAddRule() {
    setRuleForm({ ...EMPTY_RULE_FORM, days: [...EMPTY_RULE_FORM.days] });
    setRuleDialog({ mode: "add" });
  }

  function openEditRule(rule: PricingRuleDTO) {
    setRuleForm({
      name: rule.name,
      trigger: rule.trigger,
      scope: rule.scope,
      categoryId: rule.categoryId ?? "",
      marginThreshold: String(rule.marginThreshold),
      days: Array.from({ length: DOW_COUNT }, (_, dow) => rule.daysOfWeek.includes(dow)),
      startTime: minutesToHHMM(rule.startMinute),
      endTime: minutesToHHMM(rule.endMinute),
      adjustmentPct: String(rule.adjustmentPct),
      minMarginPct: String(rule.minMarginPct),
      priority: String(rule.priority),
      isActive: rule.isActive,
    });
    setRuleDialog({ mode: "edit", rule });
  }

  // Live price board refreshes itself every minute while the tab is mounted.
  useEffect(() => {
    const id = window.setInterval(() => {
      void refreshPricing();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [refreshPricing]);

  const money = (value: number) => formatMoney(value, data.currency, lang);

  const boardItems = useMemo(
    () => [...data.preview].sort((a, b) => Number(b.hasRule) - Number(a.hasRule)),
    [data.preview]
  );
  const hasActiveRules = data.rules.some((rule) => rule.isActive);

  async function toggleRule(rule: PricingRuleDTO, next: boolean) {
    if (togglingId) return;
    setTogglingId(rule.id);
    const res = await apiPatch(`/api/tenant/smart/pricing/rules/${rule.id}`, { isActive: next });
    setTogglingId(null);
    if (res.ok) {
      toast.success(t("smart.rules.updated"));
      void refreshPricing();
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  async function deleteRule() {
    if (!ruleDeleting) return;
    const target = ruleDeleting;
    setRuleDeleting(null);
    const res = await apiDelete(`/api/tenant/smart/pricing/rules/${target.id}`);
    if (res.ok) {
      toast.success(t("smart.rules.deleted"));
      void refreshPricing();
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  return (
    <div className="space-y-4">
      {/* ── Pricing rules ──────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
          <div>
            <CardTitle className="text-base">{t("smart.rules.title")}</CardTitle>
            <CardDescription>{t("smart.rules.subtitle")}</CardDescription>
          </div>
          <Button size="sm" className="gap-1.5" onClick={openAddRule}>
            <Plus className="h-4 w-4" aria-hidden="true" /> {t("smart.rules.create")}
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {data.rules.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t("smart.rules.none")}</p>
          ) : (
            <div className="custom-scrollbar relative overflow-auto">
              <table className="w-full min-w-180 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                      {t("common.name")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-start font-medium">
                      {t("smart.rules.trigger")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-start font-medium lg:table-cell">
                      {t("smart.rules.window")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-start font-medium md:table-cell">
                      {t("smart.rules.scope")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.rules.adjustment")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-end font-medium xl:table-cell">
                      {t("smart.rules.guardrail")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-end font-medium xl:table-cell">
                      {t("smart.rules.priority")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-center font-medium">
                      {t("smart.rules.active")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                      {t("common.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rules.map((rule) => {
                    const allDays = new Set(rule.daysOfWeek).size >= DOW_COUNT;
                    const dayText = allDays
                      ? t("smart.rules.allDays")
                      : [...rule.daysOfWeek]
                          .sort((a, b) => a - b)
                          .map((d) => weekdayLabel(d, locale, "narrow"))
                          .join(" ");
                    return (
                      <tr
                        key={rule.id}
                        className="border-b transition-colors last:border-0 hover:bg-muted/40"
                      >
                        <td className="max-w-56 truncate px-4 py-3 font-medium sm:ps-6" title={rule.name}>
                          {rule.name}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant="outline"
                            className={cn("font-medium", TRIGGER_STYLES[rule.trigger])}
                          >
                            {t(`smart.trigger.${rule.trigger}`)}
                          </Badge>
                        </td>
                        <td className="hidden whitespace-nowrap px-4 py-3 text-muted-foreground lg:table-cell">
                          <span dir="ltr" className="tabular-nums">
                            {minutesToHHMM(rule.startMinute)} – {minutesToHHMM(rule.endMinute)}
                          </span>
                          <span className="ms-1.5 text-xs">{dayText}</span>
                        </td>
                        <td className="hidden max-w-48 truncate px-4 py-3 text-muted-foreground md:table-cell">
                          {t(`smart.scope.${rule.scope}`)}
                          {rule.scope === "CATEGORY" && rule.categoryName
                            ? ` · ${rule.categoryName}`
                            : ""}
                        </td>
                        <td
                          className={cn(
                            "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums",
                            rule.adjustmentPct < 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : rule.adjustmentPct > 0
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-muted-foreground"
                          )}
                          dir="ltr"
                        >
                          {signedPct(rule.adjustmentPct, lang)}
                        </td>
                        <td
                          className="hidden whitespace-nowrap px-4 py-3 text-end tabular-nums text-muted-foreground xl:table-cell"
                          dir="ltr"
                        >
                          {formatNumber(rule.minMarginPct, lang)} %
                        </td>
                        <td className="hidden px-4 py-3 text-end tabular-nums text-muted-foreground xl:table-cell">
                          {formatNumber(rule.priority, lang)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <Switch
                            checked={rule.isActive}
                            disabled={togglingId === rule.id}
                            onCheckedChange={(v) => void toggleRule(rule, v)}
                            aria-label={`${t("smart.rules.active")} — ${rule.name}`}
                          />
                        </td>
                        <td className="px-4 py-3 sm:pe-6">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => openEditRule(rule)}
                              aria-label={`${t("common.edit")} — ${rule.name}`}
                              title={t("common.edit")}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => setRuleDeleting(rule)}
                              aria-label={`${t("common.delete")} — ${rule.name}`}
                              title={t("common.delete")}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Live price board ───────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("smart.board.title")}</CardTitle>
          <CardDescription className="flex flex-wrap items-center gap-x-2">
            <span>{t("smart.board.subtitle")}</span>
            <span className="text-xs">
              {t("smart.board.refreshedAt", { time: formatTime(data.now, lang) })}
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {!hasActiveRules ? (
            <div className="px-4 pb-2 sm:px-6">
              <Alert>
                <Info aria-hidden="true" />
                <AlertDescription>{t("smart.board.noRules")}</AlertDescription>
              </Alert>
            </div>
          ) : null}
          {boardItems.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t("analytics.noData")}</p>
          ) : (
            <div className="custom-scrollbar relative max-h-96 overflow-auto">
              <table className="w-full min-w-160 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                      {t("smart.board.colItem")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.board.colBase")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.board.colNow")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.board.colAdjustment")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-start font-medium">
                      {t("smart.board.colRule")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                      {t("smart.board.colMargin")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {boardItems.map((item) => {
                    const localized = pick(item, "name");
                    return (
                      <tr
                        key={item.menuItemId}
                        className={cn(
                          "border-b transition-colors last:border-0 hover:bg-muted/40",
                          item.hasRule && "bg-primary/[0.03]"
                        )}
                      >
                        <td className="max-w-44 px-4 py-3 sm:ps-6">
                          <p className="truncate font-medium" title={localized}>
                            {localized}
                          </p>
                          {item.categoryName ? (
                            <p className="truncate text-xs text-muted-foreground">{item.categoryName}</p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums text-muted-foreground">
                          {money(item.basePrice)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-end">
                          <div className="flex flex-col items-end gap-1">
                            <span
                              className={cn(
                                "font-semibold tabular-nums",
                                item.adjustmentPct < 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : item.adjustmentPct > 0
                                    ? "text-amber-600 dark:text-amber-400"
                                    : "text-foreground"
                              )}
                            >
                              {money(item.adjustedPrice)}
                            </span>
                            {item.clamped ? (
                              <Badge
                                variant="outline"
                                className="border-amber-500/30 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-700 dark:text-amber-400"
                              >
                                {t("smart.board.clamped")}
                              </Badge>
                            ) : null}
                          </div>
                        </td>
                        <td
                          className={cn(
                            "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums",
                            item.adjustmentPct < 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : item.adjustmentPct > 0
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-muted-foreground"
                          )}
                          dir="ltr"
                        >
                          {item.adjustmentPct === 0 ? "—" : signedPct(item.adjustmentPct, lang)}
                        </td>
                        <td className="max-w-48 px-4 py-3">
                          {item.ruleName ? (
                            <Badge variant="outline" className="max-w-44 truncate font-medium" title={item.ruleName}>
                              {item.ruleName}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums sm:pe-6">
                          <span dir="ltr">
                            <span className="text-muted-foreground">
                              {formatNumber(Math.round(item.baseMarginPct), lang)} %
                            </span>
                            <span className="mx-1" aria-hidden="true">
                              →
                            </span>
                            <span
                              className={cn(
                                "font-medium",
                                item.finalMarginPct < 0 && "text-red-600 dark:text-red-400"
                              )}
                            >
                              {formatNumber(Math.round(item.finalMarginPct), lang)} %
                            </span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Adjustment log ─────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{t("smart.adjustlog.title")}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {data.logs.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {t("smart.adjustlog.none")}
            </p>
          ) : (
            <div className="custom-scrollbar relative max-h-96 overflow-auto">
              <table className="w-full min-w-160 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                      {t("smart.adjustlog.colTime")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-start font-medium">
                      {t("smart.adjustlog.colItem")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.adjustlog.colChange")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("smart.adjustlog.colMargin")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                      {t("smart.adjustlog.colSource")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.logs.map((log) => (
                    <tr
                      key={log.id}
                      className="border-b transition-colors last:border-0 hover:bg-muted/40"
                    >
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground sm:ps-6">
                        {formatTime(log.createdAt, lang)}
                      </td>
                      <td className="max-w-40 truncate px-4 py-3 font-medium" title={log.itemName}>
                        {log.itemName}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums" dir="ltr">
                        <span className="text-muted-foreground">{money(log.basePrice)}</span>
                        <span className="mx-1" aria-hidden="true">
                          →
                        </span>
                        <span className="font-medium">{money(log.adjustedPrice)}</span>
                        <span
                          className={cn(
                            "ms-1.5 font-medium",
                            log.adjustmentPct < 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-amber-600 dark:text-amber-400"
                          )}
                        >
                          ({signedPct(log.adjustmentPct, lang)})
                        </span>
                      </td>
                      <td
                        className={cn(
                          "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums",
                          log.finalMarginPct < 0 && "text-red-600 dark:text-red-400"
                        )}
                        dir="ltr"
                      >
                        {formatNumber(Math.round(log.finalMarginPct), lang)} %
                      </td>
                      <td className="px-4 py-3 sm:pe-6">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Badge
                            variant="outline"
                            className={cn(
                              "font-medium",
                              log.source === "ORDER"
                                ? "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-400"
                                : "border-border bg-muted text-muted-foreground"
                            )}
                          >
                            {log.source === "ORDER"
                              ? t("smart.adjustlog.sourceOrder")
                              : t("smart.adjustlog.sourcePreview")}
                          </Badge>
                          {log.clamped ? (
                            <Badge
                              variant="outline"
                              className="border-amber-500/30 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-700 dark:text-amber-400"
                            >
                              {t("smart.board.clamped")}
                            </Badge>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Rule dialog + delete confirm ───────────────────────────────── */}
      <RuleDialog
        open={ruleDialog !== null}
        editing={ruleDialog?.mode === "edit" ? ruleDialog.rule : null}
        categories={categories.data?.categories ?? []}
        form={ruleForm}
        setForm={setRuleForm}
        onClose={() => setRuleDialog(null)}
        onSaved={() => void refreshPricing()}
      />
      <AlertDialog open={Boolean(ruleDeleting)} onOpenChange={(open) => !open && setRuleDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("smart.rules.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("smart.rules.deleteDesc", { name: ruleDeleting?.name ?? "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void deleteRule()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ------------------------------ dialogs ------------------------------ */

interface WeatherFormState {
  condition: WeatherCondition;
  tempHigh: string;
  tempLow: string;
}

const EMPTY_WEATHER_FORM: WeatherFormState = { condition: "SUNNY", tempHigh: "25", tempLow: "15" };

interface EventFormState {
  title: string;
  date: string;
  impact: string;
  notes: string;
}

const EMPTY_EVENT_FORM: EventFormState = { title: "", date: "", impact: "1.5", notes: "" };

function WeatherOverrideDialog({
  day,
  form,
  setForm,
  onClose,
  onSaved,
}: {
  day: WeatherDayDTO | null;
  form: WeatherFormState;
  setForm: React.Dispatch<React.SetStateAction<WeatherFormState>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !day) return;
    setBusy(true);
    const res = await apiPost("/api/tenant/smart/weather", {
      date: day.date,
      condition: form.condition,
      tempHigh: Number(form.tempHigh),
      tempLow: Number(form.tempLow),
    });
    setBusy(false);
    if (res.ok) {
      toast.success(t("smart.weather.updated"));
      onClose();
      onSaved();
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  async function revert() {
    if (busy || !day) return;
    setBusy(true);
    const res = await apiDelete(`/api/tenant/smart/weather?date=${day.date}`);
    setBusy(false);
    if (res.ok) {
      toast.success(t("smart.weather.reverted"));
      onClose();
      onSaved();
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  return (
    <Dialog open={Boolean(day)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("smart.weather.override")}</DialogTitle>
          {day ? (
            <DialogDescription>{dayLabel(day.date, locale)}</DialogDescription>
          ) : null}
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="weather-condition">{t("smart.weather.condition")}</Label>
            <Select
              value={form.condition}
              onValueChange={(v) => setForm((f) => ({ ...f, condition: v as WeatherCondition }))}
            >
              <SelectTrigger id="weather-condition" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WEATHER_CONDITIONS.map((cond) => {
                  const ConditionIcon = WEATHER_ICONS[cond];
                  return (
                    <SelectItem key={cond} value={cond}>
                      <span className="flex items-center gap-2">
                        <ConditionIcon className="h-4 w-4 text-primary" aria-hidden="true" />
                        {t(`weather.cond.${cond}`)}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="weather-high">{t("smart.weather.tempHigh")}</Label>
              <Input
                id="weather-high"
                type="number"
                step="1"
                dir="ltr"
                value={form.tempHigh}
                onChange={(e) => setForm((f) => ({ ...f, tempHigh: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="weather-low">{t("smart.weather.tempLow")}</Label>
              <Input
                id="weather-low"
                type="number"
                step="1"
                dir="ltr"
                value={form.tempLow}
                onChange={(e) => setForm((f) => ({ ...f, tempLow: e.target.value }))}
                required
              />
            </div>
          </div>
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              onClick={() => void revert()}
              disabled={busy || day?.source !== "MANUAL"}
              className="gap-1.5 text-muted-foreground hover:text-destructive"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              {t("smart.weather.revert")}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={busy} className="gap-2">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                {busy ? t("common.saving") : t("common.save")}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EventDialog({
  open,
  editing,
  form,
  setForm,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: CalendarEventDTO | null;
  form: EventFormState;
  setForm: React.Dispatch<React.SetStateAction<EventFormState>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const impact = Number(form.impact);
    if (!Number.isFinite(impact)) return;
    const payload = {
      title: form.title.trim(),
      date: form.date,
      impactFactor: impact,
      // Empty string clears the notes server-side ("" → null).
      notes: form.notes.trim(),
    };
    setBusy(true);
    const res = editing
      ? await apiPatch(`/api/tenant/smart/events/${editing.id}`, payload)
      : await apiPost("/api/tenant/smart/events", payload);
    setBusy(false);
    if (res.ok) {
      toast.success(editing ? t("smart.events.updated") : t("smart.events.added"));
      onClose();
      onSaved();
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing ? `${t("common.edit")} — ${editing.title}` : t("smart.events.add")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="event-title">{t("smart.events.name")}</Label>
            <Input
              id="event-title"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              minLength={2}
              maxLength={80}
              required
              autoFocus
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="event-date">{t("smart.events.date")}</Label>
              <Input
                id="event-date"
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="event-impact">{t("smart.events.impact")}</Label>
              <Input
                id="event-impact"
                type="number"
                step="0.1"
                min="0.5"
                max="3"
                dir="ltr"
                value={form.impact}
                onChange={(e) => setForm((f) => ({ ...f, impact: e.target.value }))}
                required
              />
              <p className="text-xs text-muted-foreground">{t("smart.events.impactHint")}</p>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="event-notes">{t("smart.events.notes")}</Label>
            <Textarea
              id="event-notes"
              rows={3}
              maxLength={200}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy} className="gap-2">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface RuleFormState {
  name: string;
  trigger: PricingTrigger;
  scope: PricingScope;
  categoryId: string;
  marginThreshold: string;
  days: boolean[]; // index 0 = Sunday … 6 = Saturday
  startTime: string;
  endTime: string;
  adjustmentPct: string;
  minMarginPct: string;
  priority: string;
  isActive: boolean;
}

const EMPTY_RULE_FORM: RuleFormState = {
  name: "",
  trigger: "PEAK_HOURS",
  scope: "ALL",
  categoryId: "",
  marginThreshold: "60",
  days: [true, true, true, true, true, true, true],
  startTime: "07:00",
  endTime: "10:00",
  adjustmentPct: "10",
  minMarginPct: "30",
  priority: "1",
  isActive: true,
};

function RuleDialog({
  open,
  editing,
  categories,
  form,
  setForm,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: PricingRuleDTO | null;
  categories: CategoryDTO[];
  form: RuleFormState;
  setForm: React.Dispatch<React.SetStateAction<RuleFormState>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, locale, pick } = useI18n();
  const [busy, setBusy] = useState(false);

  // Client-side gate: only the basics (name, days, time order, category
  // presence, finite numbers) — the server validates ranges and toasts back.
  const nameOk = form.name.trim().length >= 2 && form.name.trim().length <= 60;
  const daysOk = form.days.some(Boolean);
  const timeOk = hhmmToMinutes(form.endTime) > hhmmToMinutes(form.startTime);
  const categoryOk = form.scope !== "CATEGORY" || form.categoryId !== "";
  const numbersOk =
    Number.isFinite(Number(form.adjustmentPct)) &&
    Number.isFinite(Number(form.minMarginPct)) &&
    Number.isFinite(Number(form.priority)) &&
    (form.scope !== "HIGH_MARGIN" || Number.isFinite(Number(form.marginThreshold)));
  const canSubmit = nameOk && daysOk && timeOk && categoryOk && numbersOk;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !canSubmit) return;
    const payload = {
      name: form.name.trim(),
      trigger: form.trigger,
      daysOfWeek: form.days.flatMap((on, dow) => (on ? [dow] : [])),
      startMinute: hhmmToMinutes(form.startTime),
      endMinute: hhmmToMinutes(form.endTime),
      scope: form.scope,
      categoryId: form.scope === "CATEGORY" ? form.categoryId : null,
      marginThreshold: Math.max(0, Number(form.marginThreshold) || 0),
      adjustmentPct: Number(form.adjustmentPct) || 0,
      minMarginPct: Math.max(0, Number(form.minMarginPct) || 0),
      priority: Math.round(Number(form.priority)) || 0,
      isActive: form.isActive,
    };
    setBusy(true);
    const res = editing
      ? await apiPatch(`/api/tenant/smart/pricing/rules/${editing.id}`, payload)
      : await apiPost("/api/tenant/smart/pricing/rules", payload);
    setBusy(false);
    if (res.ok) {
      toast.success(editing ? t("smart.rules.updated") : t("smart.rules.created"));
      onClose();
      onSaved();
    } else {
      toast.error(res.error ?? t("smart.saveError"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? t("smart.rules.edit") : t("smart.rules.create")}</DialogTitle>
          <DialogDescription>{t("smart.rules.subtitle")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="rule-name">{t("smart.rules.name")}</Label>
            <Input
              id="rule-name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              maxLength={60}
              required
              autoFocus
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="rule-trigger">{t("smart.rules.trigger")}</Label>
              <Select
                value={form.trigger}
                onValueChange={(v) => setForm((f) => ({ ...f, trigger: v as PricingTrigger }))}
              >
                <SelectTrigger id="rule-trigger" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRICING_TRIGGERS.map((trigger) => (
                    <SelectItem key={trigger} value={trigger}>
                      {t(`smart.trigger.${trigger}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{t("smart.rules.triggerHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-scope">{t("smart.rules.scope")}</Label>
              <Select
                value={form.scope}
                onValueChange={(v) => setForm((f) => ({ ...f, scope: v as PricingScope }))}
              >
                <SelectTrigger id="rule-scope" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRICING_SCOPES.map((scope) => (
                    <SelectItem key={scope} value={scope}>
                      {t(`smart.scope.${scope}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {form.scope === "CATEGORY" ? (
            <div className="space-y-2">
              <Label htmlFor="rule-category">{t("smart.scope.CATEGORY")}</Label>
              <Select
                value={form.categoryId}
                onValueChange={(v) => setForm((f) => ({ ...f, categoryId: v }))}
              >
                <SelectTrigger id="rule-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {pick(category, "name")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {form.scope === "HIGH_MARGIN" ? (
            <div className="space-y-2">
              <Label htmlFor="rule-margin">{t("smart.rules.marginThreshold")}</Label>
              <Input
                id="rule-margin"
                type="number"
                step="any"
                min="0"
                dir="ltr"
                value={form.marginThreshold}
                onChange={(e) => setForm((f) => ({ ...f, marginThreshold: e.target.value }))}
                required
              />
              <p className="text-xs text-muted-foreground">
                {t("smart.rules.marginThresholdHint")}
              </p>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label>{t("smart.rules.days")}</Label>
            <div role="group" aria-label={t("smart.rules.days")} className="flex flex-wrap gap-1.5">
              {Array.from({ length: DOW_COUNT }, (_, dow) => (
                <button
                  key={dow}
                  type="button"
                  aria-pressed={form.days[dow]}
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      days: f.days.map((on, i) => (i === dow ? !on : on)),
                    }))
                  }
                  className={cn(
                    "h-9 min-w-11 rounded-md border px-2 text-xs font-medium transition-colors",
                    form.days[dow]
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                  )}
                >
                  {weekdayLabel(dow, locale)}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="rule-start">{t("smart.rules.window")}</Label>
            <div className="grid grid-cols-2 gap-3">
              <Input
                id="rule-start"
                type="time"
                dir="ltr"
                value={form.startTime}
                onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                required
              />
              <Input
                id="rule-end"
                type="time"
                dir="ltr"
                aria-label={t("smart.rules.window")}
                aria-invalid={!timeOk}
                value={form.endTime}
                onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                required
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="rule-adjust">{t("smart.rules.adjustment")}</Label>
              <Input
                id="rule-adjust"
                type="number"
                step="0.5"
                dir="ltr"
                value={form.adjustmentPct}
                onChange={(e) => setForm((f) => ({ ...f, adjustmentPct: e.target.value }))}
                required
              />
              <p className="text-xs text-muted-foreground">{t("smart.rules.adjustmentHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-guard">{t("smart.rules.guardrail")}</Label>
              <Input
                id="rule-guard"
                type="number"
                step="any"
                min="0"
                dir="ltr"
                value={form.minMarginPct}
                onChange={(e) => setForm((f) => ({ ...f, minMarginPct: e.target.value }))}
                required
              />
              <p className="text-xs text-muted-foreground">{t("smart.rules.guardrailHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="rule-priority">{t("smart.rules.priority")}</Label>
              <Input
                id="rule-priority"
                type="number"
                step="1"
                dir="ltr"
                value={form.priority}
                onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value }))}
                required
              />
              <p className="text-xs text-muted-foreground">{t("smart.rules.priorityHint")}</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <Label htmlFor="rule-active" className="text-sm font-medium">
              {t("smart.rules.active")}
            </Label>
            <Switch
              id="rule-active"
              checked={form.isActive}
              onCheckedChange={(v) => setForm((f) => ({ ...f, isActive: v }))}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !canSubmit} className="gap-2">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
