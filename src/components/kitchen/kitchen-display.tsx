"use client";

// Kitchen Display System (KDS) — full-screen realtime order board on hash
// route `kitchen`. Signed-out visitors get a compact login (they stay on the
// kitchen route after signing in); OWNER / MANAGER / STAFF see the board;
// SUPER_ADMIN gets an access-denied card (the API enforces kitchen:read too).
//
// Live data: initial GET + socket.io events (order:new / order:updated) with a
// 15s poll fallback. New orders beep softly (Web Audio API), pulse in, and
// auto-print a receipt when the tenant enabled autoPrintOnOrder.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BellRing,
  ChefHat,
  CheckCheck,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Timer,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { CafePulseLogo } from "@/components/shared/logo";
import { FullPageLoader } from "@/components/shared/full-page-loader";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { apiGet, apiPatch } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/use-realtime";
import { buildReceiptHtml, printHtml } from "@/lib/receipt";
import { formatRelative } from "@/lib/format";
import { KITCHEN_DEMO_EMAIL, KITCHEN_DEMO_PASSWORD } from "@/lib/demo";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/components/notifications/notification-bell";
import type { InvoiceDetailDTO, OrderDTO, OrderStatus } from "@/lib/types";

/* ------------------------------ constants ------------------------------ */

/** Elapsed time turns amber after 10 minutes on the board. */
const LATE_THRESHOLD_MS = 10 * 60 * 1000;
/** Active statuses shown on the board (COMPLETED/CANCELLED drop off). */
const BOARD_STATUSES: OrderStatus[] = ["PENDING", "PREPARING", "READY"];

interface ColumnDef {
  status: OrderStatus;
  titleKey: string;
  emptyKey: string;
  dot: string;
  header: string;
  action: { next: OrderStatus; labelKey: string; icon: typeof ChefHat; className: string };
}

const COLUMNS: ColumnDef[] = [
  {
    status: "PENDING",
    titleKey: "kds.colNew",
    emptyKey: "kds.emptyNew",
    dot: "bg-amber-500",
    header: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
    action: {
      next: "PREPARING",
      labelKey: "kds.startPreparing",
      icon: ChefHat,
      className:
        "bg-amber-600 text-white shadow-sm hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500",
    },
  },
  {
    status: "PREPARING",
    titleKey: "kds.colPreparing",
    emptyKey: "kds.emptyPreparing",
    dot: "bg-emerald-500",
    header: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    action: {
      next: "READY",
      labelKey: "kds.markReady",
      icon: BellRing,
      className:
        "bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500",
    },
  },
  {
    status: "READY",
    titleKey: "kds.colReady",
    emptyKey: "kds.emptyReady",
    dot: "bg-primary",
    header: "bg-primary/10 text-primary",
    action: {
      next: "COMPLETED",
      labelKey: "kds.complete",
      icon: CheckCheck,
      className: "",
    },
  },
];

/* ------------------------------ helpers ------------------------------ */

/** mm:ss elapsed since an order was created (kept LTR even in Arabic). */
function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** Soft 880 Hz beep via the Web Audio API — no asset files, never throws. */
function playBeep(): void {
  if (typeof window === "undefined") return;
  try {
    const Ctx = window.AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    const at = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.12, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.16);
    oscillator.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // Autoplay policy or missing AudioContext — silence is acceptable.
  }
}

/** Merge one order into the board: upsert while active, drop when terminal. */
function mergeOrder(prev: OrderDTO[] | null, order: OrderDTO): OrderDTO[] {
  const list = prev ?? [];
  if (BOARD_STATUSES.includes(order.status)) {
    return list.some((o) => o.id === order.id)
      ? list.map((o) => (o.id === order.id ? order : o))
      : [...list, order];
  }
  return list.filter((o) => o.id !== order.id);
}

/** Ticking clock so every elapsed timer updates once per second. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/* ------------------------------ root ------------------------------ */

export function KitchenDisplay({ navigate }: { navigate: (to: string) => void }) {
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);

  if (status === "loading") {
    return <FullPageLoader />;
  }
  if (!user) {
    return <KitchenLoginCard />;
  }
  if (user.role === "SUPER_ADMIN") {
    return <KitchenDenied navigate={navigate} />;
  }
  return <KitchenBoard navigate={navigate} />;
}

/* ------------------------------ login card ------------------------------ */

function KitchenLoginCard() {
  const { t } = useI18n();
  const login = useAuthStore((s) => s.login);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const result = await login(email, password);
      if (!result.ok) {
        setError(result.error ?? t("auth.errorFallback"));
      }
      // On success the auth store updates and the board renders in place.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-muted/40">
      {/* Language + theme stay reachable on the kitchen login */}
      <div className="absolute top-4 z-10 flex items-center gap-2 end-4">
        <LanguageSwitcher buttonVariant="ghost" />
        <ThemeToggle variant="ghost" />
      </div>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm space-y-5">
          <div className="flex justify-center">
            <CafePulseLogo size="lg" />
          </div>

          <Card className="border-border/80 shadow-lg shadow-primary/5">
            <CardHeader className="text-center">
              <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <ChefHat className="h-6 w-6" aria-hidden="true" />
              </div>
              <CardTitle className="text-xl">{t("kds.loginTitle")}</CardTitle>
              <CardDescription>{t("kds.loginDesc")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {error ? (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div className="space-y-2">
                  <Label htmlFor="kds-email">{t("common.email")}</Label>
                  <Input
                    id="kds-email"
                    type="email"
                    placeholder={t("auth.emailPlaceholder")}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="kds-password">{t("common.password")}</Label>
                  <div className="relative">
                    <Input
                      id="kds-password"
                      type={showPassword ? "text" : "password"}
                      placeholder={t("auth.passwordLoginPlaceholder")}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      className="pe-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                      aria-label={
                        showPassword ? t("common.hidePassword") : t("common.showPassword")
                      }
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <Button type="submit" className="h-11 w-full text-base" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> {t("auth.signingIn")}
                    </>
                  ) : (
                    t("common.signIn")
                  )}
                </Button>
              </form>

              <div className="space-y-2 rounded-lg border border-dashed bg-muted/50 p-3 text-sm">
                <p className="flex items-center gap-1.5 font-medium text-muted-foreground">
                  <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />{" "}
                  {t("kds.demoHint", {
                    email: KITCHEN_DEMO_EMAIL,
                    password: KITCHEN_DEMO_PASSWORD,
                  })}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    setEmail(KITCHEN_DEMO_EMAIL);
                    setPassword(KITCHEN_DEMO_PASSWORD);
                  }}
                >
                  {t("kds.demoUse")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}

/* ------------------------------ access denied ------------------------------ */

function KitchenDenied({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
      <div className="flex size-16 items-center justify-center rounded-2xl bg-red-500/10 text-red-600 dark:text-red-400">
        <ShieldAlert className="h-8 w-8" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-xl font-bold sm:text-2xl">{t("kds.accessDenied")}</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
        {t("kds.accessDeniedDesc")}
      </p>
      <Button variant="outline" className="mt-6 gap-2" onClick={() => navigate("")}>
        {t("kds.backToLanding")}
      </Button>
    </div>
  );
}

/* ------------------------------ board ------------------------------ */

function KitchenBoard({ navigate }: { navigate: (to: string) => void }) {
  const { t, lang, pick } = useI18n();
  const tenant = useAuthStore((s) => s.tenant);
  const now = useNow();

  const [orders, setOrders] = useState<OrderDTO[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Orders that just arrived — get a pulse highlight for a few seconds. */
  const [highlighted, setHighlighted] = useState<ReadonlySet<string>>(() => new Set());

  /* -- data: initial fetch + 15s poll fallback -- */
  const fetchOrders = useCallback(async () => {
    const res = await apiGet<{ orders: OrderDTO[] }>("/api/tenant/kitchen/orders");
    if (res.ok && res.data) {
      setOrders(res.data.orders);
      setLoadError(null);
    } else {
      // "" is a sentinel for the localized fallback below.
      setLoadError(res.error ?? "");
    }
  }, []);

  // Initial load — async IIFE so no setState can run synchronously in the
  // effect body (the awaited fetch resolves on a later tick).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await apiGet<{ orders: OrderDTO[] }>("/api/tenant/kitchen/orders");
      if (cancelled) return;
      if (res.ok && res.data) {
        setOrders(res.data.orders);
        setLoadError(null);
      } else {
        setLoadError(res.error ?? "");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The socket hub may restart or drop — poll as a fallback.
  useEffect(() => {
    const id = window.setInterval(() => void fetchOrders(), 15000);
    return () => window.clearInterval(id);
  }, [fetchOrders]);

  /* -- auto-print the receipt for a brand new order (tenant setting) -- */
  const autoPrintReceipt = useCallback(
    async (order: OrderDTO) => {
      if (!order.invoiceId) return;
      const res = await apiGet<{ invoice: InvoiceDetailDTO }>(
        `/api/tenant/invoices/${order.invoiceId}`
      );
      if (res.ok && res.data) {
        // Stamp the authoritative invoice status (mirrors the dashboard flow).
        const content = { ...res.data.invoice.content, status: res.data.invoice.status };
        printHtml(buildReceiptHtml(content, lang));
      } else {
        toast.error(t("kds.autoPrintFailed"));
      }
    },
    [lang, t]
  );

  /* -- realtime socket events merged into the board -- */
  const { connected } = useRealtime(tenant?.id ?? null, {
    onOrderNew: ({ order, autoPrint }) => {
      setOrders((prev) => mergeOrder(prev, order));
      setHighlighted((prev) => new Set(prev).add(order.id));
      window.setTimeout(() => {
        setHighlighted((prev) => {
          const next = new Set(prev);
          next.delete(order.id);
          return next;
        });
      }, 10000);
      playBeep();
      const tableLabel =
        order.tableNumber !== null
          ? t("common.tableN", { number: order.tableNumber })
          : t("common.takeaway");
      toast.success(t("kds.newOrderToast", { table: tableLabel }));
      if (autoPrint) void autoPrintReceipt(order);
    },
    onOrderUpdated: ({ order }) => {
      setOrders((prev) => mergeOrder(prev, order));
    },
  });

  /* -- optimistic status advance with rollback -- */
  async function advance(order: OrderDTO, next: OrderStatus) {
    if (busyId) return;
    const previous = order.status;
    setBusyId(order.id);
    setOrders((prev) =>
      (prev ?? []).map((o) => (o.id === order.id ? { ...o, status: next } : o))
    );
    const res = await apiPatch<{ order: OrderDTO }>(`/api/tenant/kitchen/orders/${order.id}`, {
      status: next,
    });
    if (res.ok) {
      if (res.data) {
        const fresh = res.data.order;
        setOrders((prev) => mergeOrder(prev, fresh));
      }
      toast.success(
        t("orders.statusToast", {
          number: order.orderNumber,
          status: t(`status.order.${next.toLowerCase()}`),
        })
      );
    } else {
      setOrders((prev) =>
        (prev ?? []).map((o) => (o.id === order.id ? { ...o, status: previous } : o))
      );
      toast.error(res.error ?? t("kds.statusFailed"));
    }
    setBusyId(null);
  }

  /* -- oldest-first, like the API orders them -- */
  const sorted = useMemo(
    () => [...(orders ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [orders]
  );
  const loading = orders === null && loadError === null;

  /* ------------------------------ render ------------------------------ */

  return (
    <div className="flex min-h-screen flex-col bg-muted/30 lg:h-screen lg:overflow-hidden">
      {/* ── Board header ─────────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-4 py-3 shadow-sm">
        <CafePulseLogo size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold sm:text-base">
            {tenant?.name ?? t("kds.loginTitle")}
          </p>
        </div>

        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold uppercase tracking-wide",
            connected
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
          )}
          title={connected ? t("kds.liveAria") : t("kds.polling")}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 animate-pulse rounded-full",
              connected ? "bg-emerald-500" : "bg-amber-500"
            )}
            aria-hidden="true"
          />
          {connected ? t("kds.live") : t("kds.polling")}
        </span>

        <div className="flex items-center gap-1.5">
          {/* Phase 6 — live notification bell (alerts target this user) */}
          <NotificationBell onNavigate={(link) => link && navigate(link)} className="size-9" />
          <LanguageSwitcher buttonVariant="ghost" />
          <ThemeToggle variant="ghost" />
          <Button
            variant="outline"
            size="icon"
            className="size-9"
            onClick={() => navigate("dashboard")}
            aria-label={t("kds.exitAria")}
            title={t("kds.exitAria")}
          >
            <LogOut className="h-4.5 w-4.5 rtl:-scale-x-100" aria-hidden="true" />
          </Button>
        </div>
      </header>

      {loadError !== null ? (
        <Alert variant="destructive" className="m-4 mb-0">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{loadError || t("kds.loadError")}</span>
            <Button variant="outline" size="sm" onClick={() => void fetchOrders()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* ── Three columns ────────────────────────────────────────────────── */}
      <main className="mx-auto grid w-full max-w-[1700px] flex-1 grid-cols-1 gap-4 p-4 lg:min-h-0 lg:grid-cols-3">
        {COLUMNS.map((column) => {
          const columnOrders = sorted.filter((order) => order.status === column.status);
          return (
            <section
              key={column.status}
              aria-label={t(column.titleKey)}
              className="flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-card/50"
            >
              <header
                className={cn(
                  "flex items-center justify-between gap-2 border-b px-4 py-3",
                  column.header
                )}
              >
                <div className="flex items-center gap-2.5">
                  <span className={cn("size-2.5 rounded-full", column.dot)} aria-hidden="true" />
                  <h2 className="text-sm font-bold uppercase tracking-wide">
                    {t(column.titleKey)}
                  </h2>
                </div>
                <Badge
                  variant="secondary"
                  className="min-w-8 justify-center bg-background/70 tabular-nums"
                  aria-label={`${t(column.titleKey)}: ${columnOrders.length}`}
                >
                  {columnOrders.length}
                </Badge>
              </header>

              <div className="custom-scrollbar max-h-[70vh] flex-1 space-y-3 overflow-y-auto p-3 lg:max-h-none">
                {loading ? (
                  Array.from({ length: 2 }).map((_, i) => (
                    <Skeleton key={i} className="h-40 w-full rounded-xl" />
                  ))
                ) : columnOrders.length === 0 ? (
                  <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 py-8 text-center">
                    <span
                      className={cn("size-2.5 rounded-full opacity-50", column.dot)}
                      aria-hidden="true"
                    />
                    <p className="max-w-48 text-sm text-muted-foreground">
                      {t(column.emptyKey)}
                    </p>
                  </div>
                ) : (
                  columnOrders.map((order) => (
                    <KitchenOrderCard
                      key={order.id}
                      order={order}
                      now={now}
                      busy={busyId === order.id}
                      highlighted={highlighted.has(order.id)}
                      action={column.action}
                      onAdvance={(next) => void advance(order, next)}
                    />
                  ))
                )}
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}

/* ------------------------------ order card ------------------------------ */

function KitchenOrderCard({
  order,
  now,
  busy,
  highlighted,
  action,
  onAdvance,
}: {
  order: OrderDTO;
  now: number;
  busy: boolean;
  highlighted: boolean;
  action: ColumnDef["action"];
  onAdvance: (next: OrderStatus) => void;
}) {
  const { t, lang, pick } = useI18n();

  const createdMs = new Date(order.createdAt).getTime();
  const elapsedMs = now - createdMs;
  const late = elapsedMs > LATE_THRESHOLD_MS;
  const ActionIcon = action.icon;

  return (
    <article
      aria-label={t("kds.orderAria", { number: order.orderNumber })}
      className={cn(
        "space-y-3 rounded-xl border bg-card p-4 shadow-sm transition-shadow",
        highlighted && "animate-in fade-in zoom-in-95 ring-2 ring-amber-400/80 duration-500"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-bold text-muted-foreground tabular-nums">
          #{order.orderNumber}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-bold tabular-nums",
            late
              ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
              : "bg-muted text-muted-foreground"
          )}
          title={t("kds.elapsedSince", { time: formatElapsed(elapsedMs) })}
        >
          <Timer className="h-3.5 w-3.5" aria-hidden="true" />
          <span dir="ltr">{formatElapsed(elapsedMs)}</span>
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="text-3xl font-extrabold leading-none tracking-tight sm:text-4xl">
          {order.tableNumber !== null
            ? t("common.tableN", { number: order.tableNumber })
            : t("common.takeaway")}
        </p>
        <span className="text-xs text-muted-foreground" title={order.createdAt}>
          {formatRelative(order.createdAt, lang)}
        </span>
      </div>

      {/* Phase 7 — waiter-assisted orders carry the entering staff member. */}
      {order.createdBy === "STAFF" && order.createdByName ? (
        <p className="-mt-1.5 inline-flex w-fit items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
          <UserRound className="h-3 w-3" aria-hidden="true" />
          {t("kds.byStaff", { name: order.createdByName })}
        </p>
      ) : null}

      <ul className="space-y-1.5 border-t pt-3">
        {order.items.map((item, index) => (
          <li key={index} className="text-sm">
            <p className="font-semibold leading-snug">
              <span className="tabular-nums">{item.qty}×</span> {pick(item, "name")}
            </p>
            {item.notes ? (
              <p className="ps-4 text-xs italic leading-snug text-amber-700 dark:text-amber-400">
                {item.notes}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      <Button
        className={cn("h-11 w-full gap-2 text-sm font-bold", action.className)}
        disabled={busy}
        onClick={() => onAdvance(action.next)}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <ActionIcon className="h-4 w-4" aria-hidden="true" />
        )}
        {t(action.labelKey)}
      </Button>
    </article>
  );
}
