"use client";

// Phase 7 — WAITER-ASSISTED ORDERING & TABLE SCANNING (Floor service).
//
// Waiters and managers enter orders on behalf of guests who cannot (or
// choose not to) order from their own device:
//
//   1. TABLE — picked from the live floor grid OR resolved by SCANNING the
//      table's QR code (camera scanner with BarcodeDetector, manual paste
//      fallback). Scanning/selection opens that table's ACTIVE session.
//   2. ORDER — items are picked from the live menu (search + categories),
//      with per-line quantities, per-line notes, a guest name and an
//      order-level note.
//   3. SEND — one tap runs the SAME server pipeline as a guest QR order
//      (availability, dynamic pricing, stock + ingredient deduction,
//      invoice, realtime KDS broadcast) with the order attributed to the
//      signed-in staff member on the order row AND the audit log.
//
// The panel also shows the table's live bill (shared guest cart included)
// and its active orders, refreshed over the realtime socket.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Armchair,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Coins,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  QrCode,
  ReceiptText,
  RefreshCw,
  ScanLine,
  Search,
  ShoppingBag,
  Trash2,
  UserRound,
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
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { OrderStatusBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiGet, apiPost } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/use-realtime";
import { formatMoney, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  CategoryDTO,
  MenuItemDTO,
  OrderDTO,
  TableBillDTO,
  TableDTO,
  TenantSettingsDTO,
  TipSummaryRow,
} from "@/lib/types";

/* ------------------------------ draft model ------------------------------ */

/** One draft line in the waiter's order builder (client-side only). */
interface DraftLine {
  menuItemId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  price: number;
  qty: number;
  notes: string;
}

/* =============================== main view =============================== */

export function WaiterView() {
  const { t, lang, pick } = useI18n();
  const user = useAuthStore((s) => s.user);
  const tenant = useAuthStore((s) => s.tenant);

  /* -- static-ish data: settings, categories, menu (fetched once) -- */
  const [settings, setSettings] = useState<TenantSettingsDTO | null>(null);
  const [categories, setCategories] = useState<CategoryDTO[] | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItemDTO[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [settingsRes, catsRes, menuRes] = await Promise.all([
        apiGet<{ settings: TenantSettingsDTO }>("/api/tenant/settings"),
        apiGet<{ categories: CategoryDTO[] }>("/api/tenant/categories"),
        apiGet<{ items: MenuItemDTO[] }>("/api/tenant/menu"),
      ]);
      if (cancelled) return;
      if (settingsRes.ok && settingsRes.data) setSettings(settingsRes.data.settings);
      if (catsRes.ok && catsRes.data) setCategories(catsRes.data.categories);
      if (menuRes.ok && menuRes.data) setMenuItems(menuRes.data.items);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const currency = settings?.currency ?? "USD";
  const taxRate = settings?.taxRate ?? 0;

  /* -- live data: tables, selected-table bill + active orders -- */
  const [tables, setTables] = useState<TableDTO[] | null>(null);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const selectedTable = useMemo(
    () => tables?.find((tb) => tb.id === selectedTableId) ?? null,
    [tables, selectedTableId]
  );

  const [bill, setBill] = useState<TableBillDTO | null>(null);
  const [activeOrders, setActiveOrders] = useState<OrderDTO[]>([]);

  const fetchTables = useCallback(async () => {
    const res = await apiGet<{ tables: TableDTO[] }>("/api/tenant/tables");
    if (res.ok && res.data) {
      setTables(res.data.tables);
      setTablesError(null);
    } else {
      setTablesError(res.error ?? "");
    }
  }, []);

  const fetchTableContext = useCallback(async (tableId: string) => {
    const [billRes, ordersRes] = await Promise.all([
      apiGet<{ bill: TableBillDTO }>(`/api/tenant/tables/${tableId}/bill`),
      apiGet<{ orders: OrderDTO[] }>("/api/tenant/orders?active=1"),
    ]);
    if (billRes.ok && billRes.data) setBill(billRes.data.bill);
    if (ordersRes.ok && ordersRes.data) {
      setActiveOrders(ordersRes.data.orders.filter((o) => o.tableId === tableId));
    }
  }, []);

  // Initial load.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await fetchTables();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchTables]);

  // Load the selected table's bill + active orders whenever it changes.
  useEffect(() => {
    if (!selectedTableId) {
      setBill(null);
      setActiveOrders([]);
      return;
    }
    void fetchTableContext(selectedTableId);
  }, [selectedTableId, fetchTableContext]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchTables();
      if (selectedTableId) await fetchTableContext(selectedTableId);
    } finally {
      setRefreshing(false);
    }
  }, [fetchTables, fetchTableContext, selectedTableId]);

  /* #55 — my tips: today + last 7 days, refreshed whenever a sitting settles. */
  const [myTips, setMyTips] = useState<TipSummaryRow | null>(null);
  const fetchTips = useCallback(async () => {
    const res = await apiGet<{ tips: TipSummaryRow[] }>("/api/tenant/tips");
    if (res.ok && res.data) {
      setMyTips(res.data.tips.find((row) => row.userId === user?.id) ?? null);
    }
  }, [user?.id]);
  useEffect(() => {
    void fetchTips();
  }, [fetchTips]);

  // Realtime: any order/cart/session change refreshes the live panels.
  // #55 — a settled sitting also refreshes the waiter's own tip totals.
  const { connected } = useRealtime(tenant?.id ?? null, {
    onOrderNew: () => {
      void fetchTables();
      if (selectedTableId) void fetchTableContext(selectedTableId);
    },
    onOrderUpdated: () => {
      void fetchTables();
      if (selectedTableId) void fetchTableContext(selectedTableId);
    },
    onCartUpdated: () => {
      void fetchTables();
      if (selectedTableId) void fetchTableContext(selectedTableId);
    },
    onSessionSettled: () => {
      void fetchTables();
      void fetchTips();
      if (selectedTableId) void fetchTableContext(selectedTableId);
    },
  });

  /* -- menu browser -- */
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string>("ALL");
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);

  const hasUncategorized = useMemo(
    () => (menuItems ?? []).some((i) => !i.categoryId),
    [menuItems]
  );

  const filteredItems = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (menuItems ?? []).filter((item) => {
      if (!item.available) return false;
      if (categoryId === "ALL") {
        // no category filter
      } else if (categoryId === "NONE") {
        if (item.categoryId) return false;
      } else if (item.categoryId !== categoryId) return false;
      if (!term) return true;
      return (
        item.name.toLowerCase().includes(term) ||
        (item.nameAr ?? "").includes(term) ||
        (item.nameFr ?? "").toLowerCase().includes(term) ||
        (item.categoryName ?? "").toLowerCase().includes(term)
      );
    });
  }, [menuItems, categoryId, search]);

  /* -- draft order -- */
  const [draft, setDraft] = useState<DraftLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const draftCount = draft.reduce((sum, line) => sum + line.qty, 0);
  const estimateSubtotal = draft.reduce((sum, line) => sum + line.qty * line.price, 0);
  const estimateTax = (estimateSubtotal * taxRate) / 100;

  const addToDraft = (item: MenuItemDTO) => {
    setDraft((prev) => {
      const existing = prev.find((l) => l.menuItemId === item.id);
      if (existing) {
        return prev.map((l) =>
          l.menuItemId === item.id ? { ...l, qty: Math.min(l.qty + 1, 20) } : l
        );
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          nameAr: item.nameAr,
          nameFr: item.nameFr,
          price: item.price,
          qty: 1,
          notes: "",
        },
      ];
    });
  };

  const setQty = (menuItemId: string, qty: number) => {
    setDraft((prev) =>
      qty <= 0
        ? prev.filter((l) => l.menuItemId !== menuItemId)
        : prev.map((l) => (l.menuItemId === menuItemId ? { ...l, qty } : l))
    );
  };

  const setLineNotes = (menuItemId: string, notes: string) => {
    setDraft((prev) => prev.map((l) => (l.menuItemId === menuItemId ? { ...l, notes } : l)));
  };

  const removeLine = (menuItemId: string) => {
    setDraft((prev) => prev.filter((l) => l.menuItemId !== menuItemId));
  };

  const clearDraft = () => {
    setDraft([]);
    setCustomerName("");
    setOrderNotes("");
    setExpandedNoteId(null);
  };

  /* -- QR scan dialog -- */
  const [scanOpen, setScanOpen] = useState(false);

  const handleTableResolved = (table: TableDTO) => {
    setSelectedTableId(table.id);
    toast.success(t("waiter.scanResolvedToast", { number: table.number }));
    // Make sure the freshly resolved table is in the grid data too.
    setTables((prev) =>
      prev?.some((tb) => tb.id === table.id) ? prev : [...(prev ?? []), table]
    );
  };

  /* -- submit the order -- */
  const sendOrder = async () => {
    if (!selectedTableId || draft.length === 0 || sending) return;
    setSending(true);
    const res = await apiPost<{ order: OrderDTO }>("/api/tenant/orders", {
      tableId: selectedTableId,
      items: draft.map((l) => ({
        menuItemId: l.menuItemId,
        quantity: l.qty,
        notes: l.notes.trim() || undefined,
      })),
      customerName: customerName.trim() || undefined,
      notes: orderNotes.trim() || undefined,
    });
    setSending(false);
    if (res.ok && res.data) {
      toast.success(
        t("waiter.sentToast", {
          number: res.data.order.orderNumber,
          table: res.data.order.tableNumber ?? "",
        })
      );
      clearDraft();
      await refresh();
    } else {
      toast.error(res.error ?? t("waiter.sendFailed"));
    }
  };

  /* -- derived display values -- */
  const billTotal = bill?.totals.total ?? selectedTable?.bill.totalDue ?? 0;
  const billOrderCount = bill?.orders.length ?? selectedTable?.bill.orderCount ?? 0;
  const guestCartQty =
    bill?.cart.reduce((sum, line) => sum + line.qty, 0) ?? selectedTable?.bill.cartQty ?? 0;

  /* ------------------------------ render ------------------------------ */

  return (
    <section aria-labelledby="waiter-heading" className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1
            id="waiter-heading"
            className="flex flex-wrap items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <ClipboardList className="h-6 w-6 text-primary" aria-hidden="true" /> {t("waiter.heading")}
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
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("waiter.subtitle")}</p>
          {user ? (
            <p className="mt-1 text-xs text-muted-foreground/80">
              {t("waiter.attributionNote", { name: user.name })}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button className="gap-2" onClick={() => setScanOpen(true)}>
            <ScanLine className="h-4 w-4" aria-hidden="true" />
            {t("waiter.scanBtn")}
          </Button>
          <RefreshButton onClick={() => void refresh()} loading={refreshing} />
        </div>
      </div>

      {/* #55 — my tips (today + last 7 days, from the settled sittings) */}
      <Card className="border-amber-500/30 bg-amber-500/5 shadow-sm">
        <CardContent className="flex flex-wrap items-center gap-4 p-4 sm:p-5">
          <span
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          >
            <Coins className="size-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t("waiter.tipsTitle")}</p>
            {myTips && (myTips.today > 0 || myTips.week > 0) ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t("waiter.tipsToday")}:{" "}
                <span className="font-semibold text-foreground">
                  {formatMoney(myTips.today, currency, lang)}
                </span>{" "}
                · {t("waiter.tipsWeek")}:{" "}
                <span className="font-semibold text-foreground">
                  {formatMoney(myTips.week, currency, lang)}
                </span>
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-muted-foreground">{t("waiter.tipsEmpty")}</p>
            )}
          </div>
          {myTips && myTips.today > 0 ? (
            <p className="text-2xl font-extrabold tabular-nums text-amber-600 dark:text-amber-400">
              {formatMoney(myTips.today, currency, lang)}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {tablesError !== null ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{tablesError || t("waiter.loadError")}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Selected table bar */}
      {selectedTable ? (
        <Card className="border-primary/30 bg-primary/5 shadow-sm">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-lg font-extrabold tabular-nums text-primary"
                aria-hidden="true"
              >
                {selectedTable.number}
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-bold">
                  {t("common.tableN", { number: selectedTable.number })}
                  {selectedTable.label ? (
                    <span className="text-sm font-normal text-muted-foreground">· {selectedTable.label}</span>
                  ) : null}
                  {bill?.session || selectedTable.bill.sessionId ? (
                    <Badge className="gap-1 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
                      {t("waiter.tableOpen")}
                    </Badge>
                  ) : (
                    <Badge variant="secondary">{t("waiter.tableFree")}</Badge>
                  )}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Armchair className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("waiter.seats", { count: selectedTable.seats })}
                  </span>
                  {bill?.session?.openedAt || selectedTable.bill.openedAt ? (
                    <span>
                      {t("waiter.sessionOpen", {
                        time: formatRelative(bill?.session?.openedAt ?? selectedTable.bill.openedAt!, lang),
                      })}
                    </span>
                  ) : null}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-end">
                <p className="text-xs font-medium text-muted-foreground">{t("waiter.billNow")}</p>
                <p className="text-lg font-extrabold tabular-nums">
                  {formatMoney(billTotal, currency, lang)}
                </p>
                <p className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
                  <ReceiptText className="h-3 w-3" aria-hidden="true" />
                  <span className="tabular-nums">{billOrderCount}</span>
                  {guestCartQty > 0 ? ` · ${t("waiter.guestCart", { count: guestCartQty })}` : ""}
                </p>
              </div>
              <Button
                variant="outline"
                className="gap-2"
                onClick={() => {
                  if (draft.length > 0) {
                    setConfirmClear(true);
                  } else {
                    setSelectedTableId(null);
                  }
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
                {t("waiter.switchTable")}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-5 xl:grid-cols-3">
        {/* LEFT — table picker or menu browser */}
        <div className="space-y-4 lg:col-span-3 xl:col-span-2">
          {!selectedTable ? (
            /* Table picker grid */
            <Card className="border-border/80 shadow-sm">
              <CardContent className="p-4 sm:p-6">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-2 font-semibold">
                      <QrCode className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                      {t("waiter.pickTable")}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t("waiter.pickTableHint")}</p>
                  </div>
                </div>
                {loading || tables === null ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <Skeleton key={i} className="h-24 w-full rounded-xl" />
                    ))}
                  </div>
                ) : tables.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">{t("waiter.emptyTables")}</p>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {tables.map((table) => {
                      const open = Boolean(table.bill.sessionId) || table.bill.orderCount > 0;
                      return (
                        <button
                          key={table.id}
                          type="button"
                          onClick={() => setSelectedTableId(table.id)}
                          aria-label={t("common.tableN", { number: table.number })}
                          className={cn(
                            "group flex flex-col items-center gap-1.5 rounded-xl border bg-card p-3 text-center shadow-sm transition-all hover:border-primary/50 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                            open && "border-emerald-500/40 bg-emerald-500/5"
                          )}
                        >
                          <span
                            className={cn(
                              "flex size-10 items-center justify-center rounded-lg text-base font-extrabold tabular-nums",
                              open ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-primary/10 text-primary"
                            )}
                          >
                            {table.number}
                          </span>
                          {open ? (
                            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              {t("waiter.tableOpen")}
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-muted-foreground">
                              {t("waiter.tableFree")}
                            </span>
                          )}
                          <span className="text-xs font-bold tabular-nums">
                            {formatMoney(table.bill.totalDue, currency, lang)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            /* Active orders on this table */
            <Card className="border-border/80 shadow-sm">
              <CardContent className="p-4 sm:p-6">
                <h2 className="mb-3 flex items-center gap-2 font-semibold">
                  <ReceiptText className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                  {t("waiter.ordersOnTable")}
                </h2>
                {activeOrders.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t("waiter.noActiveOrders")}</p>
                ) : (
                  <ul className="custom-scrollbar max-h-72 space-y-2.5 overflow-y-auto pe-1">
                    {activeOrders.map((order) => (
                      <li
                        key={order.id}
                        className={cn(
                          "rounded-lg border bg-card p-3 text-sm",
                          order.status === "PENDING" && "border-amber-500/40 bg-amber-500/5"
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold tabular-nums">#{order.orderNumber}</p>
                          <OrderStatusBadge status={order.status} />
                        </div>
                        <p className="mt-1 truncate text-muted-foreground" title={order.items.map((i) => `${i.qty}× ${pick(i, "name")}`).join(" · ")}>
                          {order.items.map((i) => `${i.qty}× ${pick(i, "name")}`).join(" · ")}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span>{formatRelative(order.createdAt, lang)}</span>
                          <span className="flex items-center gap-2">
                            <span className="font-bold tabular-nums">{formatMoney(order.total, currency, lang)}</span>
                            {order.createdBy === "STAFF" && order.createdByName ? (
                              <Badge variant="outline" className="gap-1 border-primary/40 px-1.5 py-0 text-[10px] font-semibold text-primary">
                                <UserRound className="h-3 w-3" aria-hidden="true" />
                                {t("orders.byStaff", { name: order.createdByName })}
                              </Badge>
                            ) : null}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {/* Menu browser (only when a table is selected) */}
          {selectedTable ? (
            <Card className="border-border/80 shadow-sm">
              <CardContent className="p-4 sm:p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 font-semibold">
                    <Search className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                    {t("waiter.menuTitle")}
                  </h2>
                </div>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t("waiter.searchPh")}
                    className="ps-8"
                    aria-label={t("waiter.searchPh")}
                  />
                </div>

                {/* Category chips */}
                <div className="custom-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1">
                  {[
                    { id: "ALL", label: t("waiter.allCats") },
                    ...(categories ?? []).map((c) => ({ id: c.id, label: pick(c, "name") })),
                    ...(hasUncategorized ? [{ id: "NONE", label: t("waiter.uncat") }] : []),
                  ].map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setCategoryId(chip.id)}
                      aria-pressed={categoryId === chip.id}
                      className={cn(
                        "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                        categoryId === chip.id
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                      )}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {/* Items */}
                <div className="mt-3">
                  {menuItems === null ? (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <Skeleton key={i} className="h-14 w-full rounded-lg" />
                      ))}
                    </div>
                  ) : filteredItems.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">{t("waiter.noResults")}</p>
                  ) : (
                    <div className="custom-scrollbar max-h-96 space-y-2 overflow-y-auto pe-1">
                      {filteredItems.map((item) => {
                        const soldOut = item.trackStock && item.stockCount <= 0;
                        const inDraft = draft.find((l) => l.menuItemId === item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={soldOut}
                            onClick={() => addToDraft(item)}
                            className={cn(
                              "flex w-full items-center justify-between gap-3 rounded-lg border bg-card p-3 text-start shadow-sm transition-all",
                              soldOut
                                ? "cursor-not-allowed opacity-50"
                                : "hover:border-primary/50 hover:shadow-md",
                              inDraft && "border-primary/50 bg-primary/5"
                            )}
                            aria-label={`${t("waiter.add")}: ${pick(item, "name")}`}
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-semibold">{pick(item, "name")}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {formatMoney(item.price, currency, lang)}
                                {item.categoryName ? ` · ${item.categoryName}` : ""}
                              </span>
                            </span>
                            {soldOut ? (
                              <Badge variant="destructive" className="shrink-0">
                                {t("waiter.soldOut")}
                              </Badge>
                            ) : inDraft ? (
                              <Badge className="shrink-0 gap-1 bg-primary/15 text-primary hover:bg-primary/15">
                                <Check className="h-3 w-3" aria-hidden="true" />×{inDraft.qty}
                              </Badge>
                            ) : (
                              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                <Plus className="h-4 w-4" aria-hidden="true" />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        {/* RIGHT — draft order (sticky on desktop) */}
        <div className="lg:col-span-2">
          <Card className="border-border/80 shadow-sm lg:sticky lg:top-6">
            <CardContent className="p-4 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-semibold">
                  <ShoppingBag className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                  {t("waiter.draftTitle")}
                  {draftCount > 0 ? (
                    <Badge variant="secondary" className="tabular-nums">
                      {draftCount}
                    </Badge>
                  ) : null}
                </h2>
                {draft.length > 0 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-muted-foreground hover:text-destructive"
                    onClick={() => setConfirmClear(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("waiter.clearDraft")}
                  </Button>
                ) : null}
              </div>

              {!selectedTable ? (
                <div className="flex flex-col items-center gap-3 py-10 text-center">
                  <QrCode className="h-10 w-10 text-muted-foreground/40" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">{t("waiter.pickTableHint")}</p>
                  <Button className="gap-2" onClick={() => setScanOpen(true)}>
                    <ScanLine className="h-4 w-4" aria-hidden="true" />
                    {t("waiter.scanBtn")}
                  </Button>
                </div>
              ) : draft.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">{t("waiter.draftEmpty")}</p>
              ) : (
                <div className="mt-4 space-y-3">
                  <ul className="custom-scrollbar max-h-72 space-y-2.5 overflow-y-auto pe-1">
                    {draft.map((line) => (
                      <li key={line.menuItemId} className="rounded-lg border bg-card p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{pick(line, "name")}</p>
                            <p className="text-xs text-muted-foreground tabular-nums">
                              {formatMoney(line.price, currency, lang)} × {line.qty} ={" "}
                              <span className="font-semibold">
                                {formatMoney(line.price * line.qty, currency, lang)}
                              </span>
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="outline"
                              size="icon"
                              className="size-8"
                              onClick={() => setQty(line.menuItemId, line.qty - 1)}
                              aria-label={t("waiter.removeLine")}
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <span className="w-8 text-center text-sm font-bold tabular-nums">{line.qty}</span>
                            <Button
                              variant="outline"
                              size="icon"
                              className="size-8"
                              disabled={line.qty >= 20}
                              onClick={() => setQty(line.menuItemId, line.qty + 1)}
                              aria-label={t("waiter.add")}
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 text-muted-foreground hover:text-destructive"
                              onClick={() => removeLine(line.menuItemId)}
                              aria-label={t("waiter.removeLine")}
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedNoteId(expandedNoteId === line.menuItemId ? null : line.menuItemId)
                          }
                          className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                          aria-expanded={expandedNoteId === line.menuItemId}
                        >
                          {expandedNoteId === line.menuItemId ? (
                            <ChevronUp className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3 w-3" aria-hidden="true" />
                          )}
                          {line.notes.trim() ? line.notes.trim() : t("waiter.itemNotePh")}
                        </button>
                        {expandedNoteId === line.menuItemId ? (
                          <Input
                            value={line.notes}
                            onChange={(e) => setLineNotes(line.menuItemId, e.target.value)}
                            placeholder={t("waiter.itemNotePh")}
                            maxLength={200}
                            className="mt-1.5 h-8 text-xs"
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>

                  <Separator />

                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="waiter-customer" className="text-xs">
                          {t("waiter.customerName")}
                        </Label>
                        <Input
                          id="waiter-customer"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder={t("waiter.customerNamePh")}
                          maxLength={40}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="waiter-notes" className="text-xs">
                          {t("waiter.orderNotes")}
                        </Label>
                        <Textarea
                          id="waiter-notes"
                          value={orderNotes}
                          onChange={(e) => setOrderNotes(e.target.value)}
                          placeholder={t("waiter.orderNotesPh")}
                          maxLength={200}
                          className="min-h-9 resize-none"
                          rows={1}
                        />
                      </div>
                    </div>

                    <div className="rounded-lg bg-muted/60 p-3 text-sm">
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>{t("customer.subtotal")}</span>
                        <span className="tabular-nums">{formatMoney(estimateSubtotal, currency, lang)}</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-muted-foreground">
                        <span>{t("customer.tax", { rate: taxRate })}</span>
                        <span className="tabular-nums">{formatMoney(estimateTax, currency, lang)}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-extrabold">
                        <span>{t("waiter.estimate")}</span>
                        <span className="tabular-nums">
                          {formatMoney(estimateSubtotal + estimateTax, currency, lang)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground/80">
                        {t("waiter.estimateHint")}
                      </p>
                    </div>

                    <Button
                      className="h-11 w-full gap-2 text-sm font-bold"
                      disabled={sending || draft.length === 0}
                      onClick={() => void sendOrder()}
                    >
                      {sending ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      )}
                      {sending ? t("waiter.sending") : t("waiter.sendKitchen")}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* QR scan dialog */}
      <ScanDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        onResolved={(table) => {
          setScanOpen(false);
          handleTableResolved(table);
        }}
      />

      {/* Clear-draft confirm (also used when switching tables with items pending) */}
      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("waiter.clearDraftTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("waiter.clearDraftDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                clearDraft();
                setSelectedTableId(null);
                setConfirmClear(false);
              }}
            >
              {t("waiter.clearDraft")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/* ============================== scan dialog ============================== */

type CameraState = "idle" | "starting" | "scanning" | "failed" | "unsupported";

/**
 * Table QR scan dialog — camera scanning (BarcodeDetector + getUserMedia,
 * with the environment-facing camera) and a manual paste fallback that
 * accepts the same shapes: the deterministic `/menu?cafe=<slug>&table=<N>`
 * URL, a legacy `/menu/<token>` URL or a bare legacy token.
 *
 * Both paths resolve through POST /api/tenant/tables/scan, which enforces
 * that the scanned table belongs to the caller's own workspace.
 */
function ScanDialog({
  open,
  onOpenChange,
  onResolved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResolved: (table: TableDTO) => void;
}) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraState, setCameraState] = useState<CameraState>("idle");
  const [manualScan, setManualScan] = useState("");
  const [scanError, setScanError] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  const resolveScan = useCallback(
    async (scan: string) => {
      const trimmed = scan.trim();
      if (!trimmed) return;
      setResolving(true);
      setScanError(null);
      const res = await apiPost<{ table: TableDTO }>("/api/tenant/tables/scan", { scan: trimmed });
      setResolving(false);
      if (res.ok && res.data) {
        onResolved(res.data.table);
        setManualScan("");
      } else {
        setScanError(res.error ?? t("waiter.scanInvalid"));
      }
    },
    [onResolved, t]
  );

  // Camera lifecycle: start on open, fully torn down on close/unmount.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    void (async () => {
      const detectorCtor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      if (!detectorCtor || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) setCameraState("unsupported");
        return;
      }
      setCameraState("starting");
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => {});
        setCameraState("scanning");

        const detector = new detectorCtor({ formats: ["qr_code"] });
        const tick = async () => {
          if (cancelled) return;
          try {
            const codes = await detector.detect(video);
            if (codes.length > 0 && codes[0].rawValue) {
              void resolveScan(codes[0].rawValue);
              return;
            }
          } catch {
            // transient decode errors are fine — keep scanning
          }
          timer = setTimeout(() => void tick(), 300);
        };
        void tick();
      } catch {
        if (!cancelled) setCameraState("failed");
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      setCameraState("idle");
    };
  }, [open, resolveScan]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="h-5 w-5 text-primary" aria-hidden="true" />
            {t("waiter.scanTitle")}
          </DialogTitle>
          <DialogDescription>{t("waiter.scanDesc")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Camera area */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground">{t("waiter.scanCamera")}</p>
            <div className="relative aspect-video w-full overflow-hidden rounded-xl border bg-muted">
              <video
                ref={videoRef}
                muted
                playsInline
                className={cn(
                  "h-full w-full object-cover",
                  cameraState !== "scanning" && "opacity-0"
                )}
                aria-label={t("waiter.scanCamera")}
              />
              {cameraState === "scanning" ? (
                <div
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  aria-hidden="true"
                >
                  <div className="h-40 w-40 rounded-xl border-2 border-primary/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                </div>
              ) : null}
              {cameraState !== "scanning" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
                  {cameraState === "starting" || cameraState === "idle" ? (
                    <>
                      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
                      <p className="text-xs text-muted-foreground">{t("waiter.scanCameraStarting")}</p>
                    </>
                  ) : cameraState === "unsupported" ? (
                    <p className="max-w-xs text-xs text-muted-foreground">{t("waiter.scanUnsupported")}</p>
                  ) : (
                    <p className="max-w-xs text-xs text-muted-foreground">{t("waiter.scanCameraFailed")}</p>
                  )}
                </div>
              ) : (
                <p className="absolute bottom-2 start-0 end-0 text-center text-xs font-medium text-white drop-shadow">
                  {t("waiter.scanCameraScanning")}
                </p>
              )}
            </div>
          </div>

          <Separator />

          {/* Manual fallback */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-muted-foreground">{t("waiter.scanManual")}</p>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void resolveScan(manualScan);
              }}
            >
              <Input
                value={manualScan}
                onChange={(e) => setManualScan(e.target.value)}
                placeholder={t("waiter.scanManualPh")}
                dir="ltr"
                aria-label={t("waiter.scanManual")}
              />
              <Button type="submit" disabled={resolving || !manualScan.trim()} className="gap-2 shrink-0">
                {resolving ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ScanLine className="h-4 w-4" aria-hidden="true" />
                )}
                {resolving ? t("waiter.scanResolving") : t("waiter.scanResolve")}
              </Button>
            </form>
            <p className="text-[11px] leading-snug text-muted-foreground/80">{t("waiter.scanManualHint")}</p>
          </div>

          {scanError ? (
            <Alert variant="destructive">
              <AlertDescription>{scanError}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
