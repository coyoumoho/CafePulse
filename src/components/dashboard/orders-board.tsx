"use client";

// Phase 2 orders board — live ticket table fed by the realtime socket
// (order:new / order:updated) with a 30s poll fallback. Owners and managers
// can advance statuses, settle & auto-print receipts, and preview invoices.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  ClipboardList,
  Printer,
  ReceiptText,
  UserRound,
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
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OrderStatusBadge, PaymentBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiGet, apiPatch } from "@/lib/api";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/use-realtime";
import { buildReceiptHtml, printHtml } from "@/lib/receipt";
import { formatMoney, formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PAYMENT_METHODS } from "@/lib/types";
import type {
  InvoiceDetailDTO,
  OrderDTO,
  OrderStatus,
  PaymentMethod,
  TenantSettingsDTO,
} from "@/lib/types";

type TabKey = "all" | "active" | "completed";
const ACTIVE_STATUSES: OrderStatus[] = ["PENDING", "PREPARING", "READY"];
const NEXT_STATUS: Partial<Record<OrderStatus, { next: OrderStatus; labelKey: string }>> = {
  PENDING: { next: "PREPARING", labelKey: "orders.advancePreparing" },
  PREPARING: { next: "READY", labelKey: "orders.advanceReady" },
  READY: { next: "COMPLETED", labelKey: "orders.advanceComplete" },
};

export function OrdersBoard() {
  const { t, lang, pick } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const tenant = useAuthStore((s) => s.tenant);
  const canStatus = can(role, "orders:status");
  const canSettle = can(role, "orders:settle");

  /* -- orders data (custom fetch: silent polling + realtime refetch) -- */
  const [orders, setOrders] = useState<OrderDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchOrders = useCallback(async () => {
    const res = await apiGet<{ orders: OrderDTO[] }>("/api/tenant/orders");
    if (res.ok && res.data) {
      setOrders(res.data.orders);
      setError(null);
    } else {
      setError(res.error ?? "");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  // 30s poll fallback — the socket hub may restart or drop.
  useEffect(() => {
    const id = window.setInterval(() => void fetchOrders(), 30000);
    return () => window.clearInterval(id);
  }, [fetchOrders]);

  // Manual refresh only — spins the toolbar button.
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchOrders();
    } finally {
      setRefreshing(false);
    }
  }, [fetchOrders]);

  const { connected } = useRealtime(tenant?.id ?? null, {
    onOrderNew: () => void fetchOrders(),
    onOrderUpdated: () => void fetchOrders(),
  });

  /* -- tenant settings (currency + auto-print flag), fetched once -- */
  const [settings, setSettings] = useState<TenantSettingsDTO | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await apiGet<{ settings: TenantSettingsDTO }>("/api/tenant/settings");
      if (!cancelled && res.ok && res.data) setSettings(res.data.settings);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const currency = settings?.currency ?? "USD";

  /* -- filters -- */
  const [tab, setTab] = useState<TabKey>("all");
  const allOrders = orders ?? [];
  const counts = useMemo(
    () => ({
      all: allOrders.length,
      active: allOrders.filter((o) => ACTIVE_STATUSES.includes(o.status)).length,
      completed: allOrders.filter((o) => o.status === "COMPLETED").length,
    }),
    [allOrders]
  );
  const visible = useMemo(() => {
    if (tab === "active") return allOrders.filter((o) => ACTIVE_STATUSES.includes(o.status));
    if (tab === "completed") return allOrders.filter((o) => o.status === "COMPLETED");
    return allOrders;
  }, [allOrders, tab]);

  /* -- status mutations -- */
  const [busyId, setBusyId] = useState<string | null>(null);

  async function advanceStatus(order: OrderDTO, next: OrderStatus) {
    setBusyId(order.id);
    const previous = order.status;
    setOrders((prev) =>
      (prev ?? []).map((o) => (o.id === order.id ? { ...o, status: next } : o))
    );
    const res = await apiPatch<{ order: OrderDTO }>(`/api/tenant/orders/${order.id}`, { status: next });
    setBusyId(null);
    if (res.ok) {
      if (res.data) {
        const fresh = res.data.order;
        setOrders((prev) => (prev ?? []).map((o) => (o.id === fresh.id ? fresh : o)));
      }
      toast.success(
        t("orders.statusToast", { number: order.orderNumber, status: t(`status.order.${next.toLowerCase()}`) })
      );
    } else {
      setOrders((prev) =>
        (prev ?? []).map((o) => (o.id === order.id ? { ...o, status: previous } : o))
      );
      toast.error(res.error ?? t("orders.statusFailed"));
    }
  }

  /* -- settle & print -- */
  const [settling, setSettling] = useState<OrderDTO | null>(null);
  const [settlingBusy, setSettlingBusy] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");

  const paymentLabel = (method: string) =>
    method === "CASH"
      ? t("payment.cash")
      : method === "CARD"
        ? t("payment.card")
        : method === "MOBILE"
          ? t("payment.mobile")
          : method;

  async function confirmSettle() {
    if (!settling) return;
    const target = settling;
    setSettling(null);
    setSettlingBusy(true);
    setBusyId(target.id);
    const res = await apiPatch<{ order: OrderDTO }>(`/api/tenant/orders/${target.id}`, {
      action: "settle",
      paymentMethod,
    });
    setBusyId(null);
    setSettlingBusy(false);
    if (res.ok) {
      toast.success(t("orders.settledToast", { number: target.orderNumber }));
      void fetchOrders();
      if (settings?.autoPrintOnSettle && res.data?.order.invoiceId) {
        const inv = await apiGet<{ invoice: InvoiceDetailDTO }>(
          `/api/tenant/invoices/${res.data.order.invoiceId}`
        );
        if (inv.ok && inv.data) {
          const content = { ...inv.data.invoice.content, status: inv.data.invoice.status };
          printHtml(buildReceiptHtml(content, lang));
        } else {
          toast.error(t("orders.invoiceLoadFailed"));
        }
      }
    } else {
      toast.error(res.error ?? t("orders.settleFailed"));
    }
  }

  /* -- invoice preview & order details -- */
  const [preview, setPreview] = useState<{ order: OrderDTO; html: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);
  const [detailOrder, setDetailOrder] = useState<OrderDTO | null>(null);

  async function openPreview(order: OrderDTO) {
    if (!order.invoiceId) return;
    setPreviewLoading(order.id);
    const res = await apiGet<{ invoice: InvoiceDetailDTO }>(`/api/tenant/invoices/${order.invoiceId}`);
    setPreviewLoading(null);
    if (res.ok && res.data) {
      const content = { ...res.data.invoice.content, status: res.data.invoice.status };
      setPreview({ order, html: buildReceiptHtml(content, lang) });
    } else {
      toast.error(res.error ?? t("orders.invoiceLoadFailed"));
    }
  }

  const noItemsLabel = t("orders.noItems") === "orders.noItems" ? "لا توجد منتجات مسجلة" : t("orders.noItems");
  const detailsLabel = t("common.details") === "common.details" ? "تفاصيل الطلب" : t("common.details");

  /* ------------------------------ render ------------------------------ */

  return (
    <section aria-labelledby="orders-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="orders-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <ClipboardList className="h-6 w-6 text-primary" aria-hidden="true" /> {t("orders.heading")}
            {connected ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                title={t("orders.liveAria")}
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
                {t("orders.live")}
              </span>
            ) : null}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {canStatus ? t("orders.subLive") : t("orders.subReadOnly")}
          </p>
        </div>
        <RefreshButton onClick={() => void refresh()} loading={refreshing} />
      </div>

      {error !== null ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error || t("orders.loadError")}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 bg-muted/60 p-1 sm:w-auto">
          <TabsTrigger value="all" className="gap-1.5">
            {t("orders.tabAll")} <span className="text-xs text-muted-foreground tabular-nums">{counts.all}</span>
          </TabsTrigger>
          <TabsTrigger value="active" className="gap-1.5">
            {t("orders.tabActive")}{" "}
            <span className="text-xs text-muted-foreground tabular-nums">{counts.active}</span>
          </TabsTrigger>
          <TabsTrigger value="completed" className="gap-1.5">
            {t("orders.tabCompleted")}{" "}
            <span className="text-xs text-muted-foreground tabular-nums">{counts.completed}</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <Card className="border-border/80 shadow-sm">
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <ClipboardList className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">
                {tab === "all"
                  ? t("orders.emptyAll")
                  : tab === "active"
                    ? t("orders.emptyActive")
                    : t("orders.emptyCompleted")}
              </p>
            </div>
          ) : (
            <div className="custom-scrollbar max-h-[65vh] overflow-auto">
              <table className="w-full min-w-180 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3.5 text-start font-medium sm:ps-6">{t("orders.colOrder")}</th>
                    <th className="px-4 py-3.5 text-start font-medium">{t("orders.colItems")}</th>
                    <th className="px-4 py-3.5 text-end font-medium">{t("orders.colTotal")}</th>
                    <th className="px-4 py-3.5 text-center font-medium">{t("orders.colPayment")}</th>
                    <th className="px-4 py-3.5 text-center font-medium">{t("orders.colStatus")}</th>
                    {canStatus || canSettle ? (
                      <th className="px-4 py-3.5 text-end font-medium sm:pe-6">{t("common.actions")}</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((order) => {
                    const advance = NEXT_STATUS[order.status];
                    const busy = busyId === order.id;
                    return (
                      <tr
                        key={order.id}
                        className={cn(
                          "border-b transition-colors last:border-0 hover:bg-muted/40",
                          order.status === "PENDING" && "bg-amber-500/5"
                        )}
                      >
                        <td className="px-4 py-3.5 align-top sm:ps-6">
                          <p className="font-semibold tabular-nums">#{order.orderNumber}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {order.tableNumber ? (
                              <Badge variant="secondary" className="font-medium">
                                {t("common.tableN", { number: order.tableNumber })}
                              </Badge>
                            ) : (
                              <Badge variant="secondary" className="font-medium">
                                {t("common.takeaway")}
                              </Badge>
                            )}
                            {order.createdBy === "STAFF" && order.createdByName ? (
                              <Badge
                                variant="outline"
                                className="gap-1 border-primary/40 px-1.5 py-0 text-[10px] font-semibold text-primary"
                                title={t("orders.byStaff", { name: order.createdByName })}
                              >
                                <UserRound className="h-3 w-3" aria-hidden="true" />
                                {t("orders.byStaff", { name: order.createdByName })}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground" title={formatTime(order.createdAt, lang)}>
                            {formatRelative(order.createdAt, lang)}
                          </p>
                        </td>
                        <td className="min-w-64 max-w-88 px-4 py-3.5 align-top">
                          {order.items.length === 0 ? (
                            <p className="text-xs italic text-amber-600 dark:text-amber-400">
                              {noItemsLabel}
                            </p>
                          ) : (
                            <ul className="space-y-1 text-xs sm:text-sm">
                              {order.items.map((item, idx) => (
                                <li
                                  key={`${item.menuItemId ?? item.name}-${idx}`}
                                  className="flex items-start justify-between gap-2"
                                >
                                  <span className="font-medium text-foreground">
                                    <span className="tabular-nums text-primary">{item.qty}×</span>{" "}
                                    {pick(item, "name")}
                                  </span>
                                  {item.notes ? (
                                    <span className="shrink-0 italic text-muted-foreground">
                                      ({item.notes})
                                    </span>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          )}
                          {order.notes ? (
                            <p className="mt-1.5 rounded bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
                              {order.notes}
                            </p>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => setDetailOrder(order)}
                            className="mt-1.5 text-xs font-medium text-primary hover:underline"
                          >
                            {detailsLabel}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 align-top text-end font-medium tabular-nums">
                          {formatMoney(order.total, currency, lang)}
                        </td>
                        <td className="px-4 py-3.5 align-top text-center">
                          <PaymentBadge status={order.paymentStatus} />
                          {order.paymentStatus === "PAID" && order.paymentMethod ? (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {t("orders.paidWith", { method: paymentLabel(order.paymentMethod) })}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3.5 align-top text-center">
                          <OrderStatusBadge status={order.status} />
                        </td>
                        {canStatus || canSettle ? (
                          <td className="px-4 py-3.5 align-top sm:pe-6">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {advance && canStatus ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="gap-1.5"
                                  disabled={busy}
                                  onClick={() => void advanceStatus(order, advance.next)}
                                >
                                  {t(advance.labelKey)}
                                  <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
                                </Button>
                              ) : null}
                              {canSettle && order.paymentStatus === "UNPAID" && order.status !== "CANCELLED" ? (
                                <Button
                                  size="sm"
                                  className="gap-1.5"
                                  disabled={busy || settlingBusy}
                                  onClick={() => {
                                    setPaymentMethod("CASH");
                                    setSettling(order);
                                  }}
                                >
                                  <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  {t("orders.settlePrint")}
                                </Button>
                              ) : null}
                              {order.invoiceId ? (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                                  disabled={previewLoading === order.id}
                                  onClick={() => void openPreview(order)}
                                  aria-label={t("orders.invoiceAria", { number: order.orderNumber })}
                                  title={t("orders.invoice")}
                                >
                                  <ReceiptText className="h-4 w-4" />
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Order details modal ───────────────────────────────────────────── */}
      <Dialog open={Boolean(detailOrder)} onOpenChange={(open) => !open && setDetailOrder(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              #{detailOrder?.orderNumber} —{" "}
              {detailOrder?.tableNumber
                ? t("common.tableN", { number: detailOrder.tableNumber })
                : t("common.takeaway")}
            </DialogTitle>
            <DialogDescription>
              {detailOrder ? formatTime(detailOrder.createdAt, lang) : null}
            </DialogDescription>
          </DialogHeader>
          {detailOrder ? (
            <div className="space-y-3 text-sm">
              {detailOrder.items.length === 0 ? (
                <p className="rounded-lg border p-3 text-xs italic text-muted-foreground">
                  {noItemsLabel}
                </p>
              ) : (
                <div className="divide-y rounded-lg border">
                  {detailOrder.items.map((item, idx) => (
                    <div
                      key={`${item.menuItemId ?? item.name}-${idx}`}
                      className="flex items-center justify-between gap-3 p-2.5"
                    >
                      <div>
                        <p className="font-medium">
                          {item.qty}× {pick(item, "name")}
                        </p>
                        {item.notes ? (
                          <p className="text-xs italic text-muted-foreground">{item.notes}</p>
                        ) : null}
                      </div>
                      {typeof item.price === "number" ? (
                        <span className="tabular-nums text-muted-foreground">
                          {formatMoney(item.price * item.qty, currency, lang)}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
              {detailOrder.notes ? (
                <p className="rounded-lg bg-muted/60 p-2.5 text-xs text-muted-foreground">
                  {detailOrder.notes}
                </p>
              ) : null}
              <div className="flex items-center justify-between border-t pt-2.5 font-semibold">
                <span>{t("orders.colTotal")}</span>
                <span className="tabular-nums">{formatMoney(detailOrder.total, currency, lang)}</span>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ── Settle confirm ────────────────────────────────────────────────── */}
      <AlertDialog open={Boolean(settling)} onOpenChange={(open) => !open && setSettling(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("orders.settleTitle", { number: settling?.orderNumber ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("orders.settleDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2.5">
            <p id="settle-payment-label" className="text-sm font-medium">
              {t("orders.paymentMethod")}
            </p>
            <RadioGroup
              value={paymentMethod}
              onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}
              aria-labelledby="settle-payment-label"
              className="grid gap-2 sm:grid-cols-3"
            >
              {PAYMENT_METHODS.map((m) => (
                <Label
                  key={m}
                  htmlFor={`settle-pm-${m}`}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border p-3 font-normal transition-colors has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10 has-[[data-state=checked]]:font-medium"
                >
                  <RadioGroupItem id={`settle-pm-${m}`} value={m} />
                  {t(`payment.${m.toLowerCase()}`)}
                </Label>
              ))}
            </RadioGroup>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void confirmSettle()}>{t("orders.settleAction")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Invoice preview ───────────────────────────────────────────────── */}
      <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("orders.invoiceTitle", { number: preview?.order.orderNumber ?? "" })}
            </DialogTitle>
            <DialogDescription>{t("orders.invoice")}</DialogDescription>
          </DialogHeader>
          {preview ? (
            <div className="space-y-3">
              <div className="custom-scrollbar max-h-[60vh] overflow-y-auto rounded-lg border bg-white">
                <iframe
                  srcDoc={preview.html}
                  title={t("orders.invoiceTitle", { number: preview.order.orderNumber })}
                  className="h-[480px] w-full border-0"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" className="gap-2" onClick={() => printHtml(preview.html)}>
                  <Printer className="h-4 w-4" /> {t("common.print")}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}