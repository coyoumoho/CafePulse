"use client";

// Tables & QR manager — responsive card grid with per-table QR codes, live
// BILL status (open orders + shared cart, refreshed over the realtime socket),
// add/edit/delete dialogs (permission-gated), QR preview + download + thermal
// ticket printing, a printable A4 sheet for every table, and the table BILL
// dialog: an itemized, real-time breakdown of that table's orders pulled
// fresh from the database, with print + settle-and-print.

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BadgeCheck,
  Coins,
  Copy,
  Download,
  Gift,
  Pencil,
  Printer,
  QrCode,
  ReceiptText,
  ShoppingBag,
  Trash2,
  Users,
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { OrderStatusBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/use-realtime";
import { buildQrSheetHtml, buildTableBillHtml, esc, printHtml } from "@/lib/receipt";
import { regenerateTableQrs, tableQrIsCurrent } from "@/lib/qr-client";
import { formatMoney, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PAYMENT_METHODS } from "@/lib/types";
import type {
  Lang,
  PaymentMethod,
  SettleTableResult,
  TableBillDTO,
  TableDTO,
  TenantSettingsDTO,
  TipWaiterPick,
} from "@/lib/types";

/** Small 80mm thermal ticket for a single table QR (printed via printHtml). */
function buildQrTicketHtml(table: TableDTO, cafeName: string, lang: Lang, labels: {
  table: string;
  scan: string;
  poweredBy: string;
}): string {
  const dir = lang === "ar" ? "rtl" : "ltr";
  const labelText = table.label ? ` · ${esc(table.label)}` : "";
  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body {
    margin: 0 auto; width: 302px; max-width: 302px; padding: 14px 12px;
    background: #fff; color: #000; text-align: center;
    font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
  }
  .cafe { font-size: 16px; font-weight: 800; margin-bottom: 4px; }
  img { width: 210px; height: 210px; display: block; margin: 6px auto; }
  .table-no { font-size: 18px; font-weight: 800; }
  .hint { font-size: 13px; font-weight: 700; margin-top: 4px; }
  .url { font-size: 10px; color: #333; overflow-wrap: anywhere; margin-top: 4px; }
  .powered { font-size: 10px; color: #666; margin-top: 10px; }
</style>
</head>
<body>
  <div class="cafe">${esc(cafeName)}</div>
  <img src="${table.qrDataUrl}" alt="${esc(labels.table)}">
  <div class="table-no">${esc(labels.table)}${labelText}</div>
  <div class="hint">${esc(labels.scan)}</div>
  <div class="url">${esc(table.menuUrl)}</div>
  <div class="powered">${esc(labels.poweredBy)}</div>
</body>
</html>`;
}

export function TablesManager() {
  const { t, lang, pick } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const userId = useAuthStore((s) => s.user?.id);
  const tenant = useAuthStore((s) => s.tenant);
  const canWrite = can(role, "tables:write");
  const canSettle = can(role, "orders:settle");

  const { data, error, loading, refreshing, refresh, setData } = useApiData<{ tables: TableDTO[] }>(
    "/api/tenant/tables",
    t("tables.loadError")
  );
  const tables = data?.tables ?? [];

  const setTables = (updater: (prev: TableDTO[]) => TableDTO[]) => {
    setData((prev) => (prev ? { tables: updater(prev.tables) } : prev));
  };

  /* -- tenant settings (currency + auto-print), fetched once -- */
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

  /* -- BILL dialog + settle state (declared before the realtime wiring) -- */
  const [billDialogTable, setBillDialogTable] = useState<TableDTO | null>(null);
  const [bill, setBill] = useState<TableBillDTO | null>(null);
  const [billLoading, setBillLoading] = useState(false);
  const [billError, setBillError] = useState<string | null>(null);
  const [settling, setSettling] = useState<TableDTO | null>(null);
  const [settlingBusy, setSettlingBusy] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  // #55 — tip at settlement: free-text amount + the waiter it goes to.
  const [tipAmount, setTipAmount] = useState("");
  const [tipToUserId, setTipToUserId] = useState("");
  const [waiters, setWaiters] = useState<TipWaiterPick[]>([]);

  /* #55 — waiter picks for tip attribution (settlers: OWNER + MANAGER). */
  useEffect(() => {
    if (!canSettle) return;
    let cancelled = false;
    void (async () => {
      const res = await apiGet<{ waiters: TipWaiterPick[] }>("/api/tenant/tips");
      if (!cancelled && res.ok && res.data) setWaiters(res.data.waiters);
    })();
    return () => {
      cancelled = true;
    };
  }, [canSettle]);

  /** Fetches the table's REAL-TIME itemized bill from the database. */
  const fetchBill = useCallback(
    async (table: TableDTO) => {
      setBillLoading(true);
      const res = await apiGet<{ bill: TableBillDTO }>(`/api/tenant/tables/${table.id}/bill`);
      setBillLoading(false);
      if (res.ok && res.data) {
        setBill(res.data.bill);
        setBillError(null);
      } else {
        setBillError(res.error ?? t("tables.billLoadError"));
      }
    },
    [t]
  );

  /* -- realtime: live bill status per table (orders, shared cart, settle) -- */
  const handleLiveChange = useCallback(() => {
    void refresh();
    // The open bill dialog re-pulls fresh data from the database.
    if (billDialogTable) void fetchBill(billDialogTable);
  }, [refresh, billDialogTable, fetchBill]);
  useRealtime(tenant?.id ?? null, {
    onOrderNew: () => handleLiveChange(),
    onOrderUpdated: () => handleLiveChange(),
    onCartUpdated: () => handleLiveChange(),
    onSessionSettled: () => handleLiveChange(),
  });

  /* -- THE QR ORIGIN FIX: re-mint every QR on the CLIENT ----------------
   *
   * The server mints QRs from proxy-header heuristics, which can collapse
   * to a broken, unsecured `http://localhost:3000`-style URL behind gateways
   * that don't forward the original host. The link a guest actually scans
   * must use the origin the OPERATOR's browser is on, so after every fetch
   * each table's menuUrl + QR PNG is rebuilt from `window.location.origin`
   * (HTTPS when served over HTTPS, the public host when accessed through
   * the gateway). Already-current rows are skipped, so the pass converges
   * after one rebuild instead of looping on the state update. */
  const tenantSlug = tenant?.slug ?? "";
  useEffect(() => {
    if (!data?.tables?.length || !tenantSlug) return;
    if (data.tables.every((tb) => tableQrIsCurrent(tb, tenantSlug))) return;
    let cancelled = false;
    void (async () => {
      const remapped = await regenerateTableQrs(data.tables, tenantSlug);
      if (!cancelled) setData((prev) => (prev ? { ...prev, tables: remapped } : prev));
    })();
    return () => {
      cancelled = true;
    };
  }, [data, tenantSlug, setData]);

  /* -- add dialog -- */
  const nextNumber = useMemo(
    () => (tables.length ? Math.max(...tables.map((tb) => tb.number)) + 1 : 1),
    [tables]
  );
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({ number: "", label: "", seats: "2" });
  const [addSubmitting, setAddSubmitting] = useState(false);

  function openAdd() {
    setAddForm({ number: String(nextNumber), label: "", seats: "2" });
    setAddOpen(true);
  }

  async function submitAdd(e: React.FormEvent) {
    e.preventDefault();
    if (addSubmitting) return;
    const number = Number(addForm.number);
    if (!Number.isInteger(number) || number < 1 || number > 9999) {
      toast.error(t("tables.actionFailed"));
      return;
    }
    setAddSubmitting(true);
    const res = await apiPost<{ table: TableDTO }>("/api/tenant/tables", {
      number,
      label: addForm.label.trim() || undefined,
      seats: Number(addForm.seats) || 2,
    });
    setAddSubmitting(false);
    if (res.ok && res.data) {
      setTables((prev) => [...prev, res.data!.table].sort((a, b) => a.number - b.number));
      toast.success(t("tables.tableAdded", { number: res.data.table.number }));
      setAddOpen(false);
    } else if (res.status === 409) {
      toast.error(t("tables.dupNumber"));
    } else {
      toast.error(res.error ?? t("tables.actionFailed"));
    }
  }

  /* -- edit dialog -- */
  const [editing, setEditing] = useState<TableDTO | null>(null);
  const [editForm, setEditForm] = useState({ label: "", seats: "2", isActive: true });
  const [editSubmitting, setEditSubmitting] = useState(false);

  function openEdit(table: TableDTO) {
    setEditing(table);
    setEditForm({
      label: table.label ?? "",
      seats: String(table.seats),
      isActive: table.isActive,
    });
  }

  async function submitEdit(e: React.FormEvent) {
    e.preventDefault();
    if (editSubmitting || !editing) return;
    setEditSubmitting(true);
    const res = await apiPatch<{ table: TableDTO }>(`/api/tenant/tables/${editing.id}`, {
      label: editForm.label.trim() || null,
      seats: Number(editForm.seats) || 2,
      isActive: editForm.isActive,
    });
    setEditSubmitting(false);
    if (res.ok && res.data) {
      const updated = res.data.table;
      setTables((prev) => prev.map((tb) => (tb.id === updated.id ? updated : tb)));
      toast.success(t("tables.tableUpdated", { number: updated.number }));
      setEditing(null);
    } else {
      toast.error(res.error ?? t("tables.actionFailed"));
    }
  }

  /* -- delete -- */
  const [deleting, setDeleting] = useState<TableDTO | null>(null);

  async function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    const res = await apiDelete(`/api/tenant/tables/${target.id}`);
    if (res.ok) {
      setTables((prev) => prev.filter((tb) => tb.id !== target.id));
      toast.success(t("tables.tableDeleted", { number: target.number }));
    } else if (res.status === 409) {
      toast.error(t("tables.deleteBlocked"));
    } else {
      toast.error(res.error ?? t("tables.actionFailed"));
    }
  }

  /* -- QR dialog -- */
  const [qrTable, setQrTable] = useState<TableDTO | null>(null);

  async function copyMenuUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("common.copied"));
    } catch {
      // Clipboard may be blocked (http context) — select-friendly fallback.
      toast.error(url);
    }
  }

  function printTicket(table: TableDTO) {
    printHtml(
      buildQrTicketHtml(table, tenant?.name ?? "", lang, {
        table: t("common.tableN", { number: table.number }),
        scan: t("tables.scanHint"),
        poweredBy: t("common.poweredBy"),
      })
    );
  }

  /** Print an A4 sheet with every table's QR (re-fetches fresh QRs first,
   *  re-minted against the ACTIVE window origin so the printed URLs are
   *  exactly what a guest's phone can open). */
  async function printAllQrs() {
    const res = await apiGet<{ tables: TableDTO[] }>("/api/tenant/tables");
    if (res.ok && res.data && res.data.tables.length > 0) {
      const tables = await regenerateTableQrs(res.data.tables, tenantSlug);
      printHtml(buildQrSheetHtml(tables, tenant?.name ?? "", lang));
    } else {
      toast.error(res.error ?? t("tables.loadError"));
    }
  }

  /* -- BILL dialog helpers -- */

  function openBill(table: TableDTO) {
    setBillDialogTable(table);
    setBill(null);
    setBillError(null);
    void fetchBill(table);
  }

  /** Prints the CURRENT bill (UNPAID stamp) straight from live DB data. */
  function printBill(current: TableBillDTO) {
    printHtml(buildTableBillHtml(current, lang, tenant?.name ?? ""));
  }

  async function confirmSettle() {
    if (!settling) return;
    const target = settling;
    // #55 — tip parsing: empty = no tip; a positive amount requires a waiter.
    const tipRaw = tipAmount.trim();
    const tipVal = tipRaw === "" ? 0 : Number(tipRaw);
    const hasOrders = (bill?.orders.length ?? 0) > 0;
    if (tipVal !== 0 && (!Number.isFinite(tipVal) || tipVal < 0)) {
      toast.error(t("tables.settleTipInvalid"));
      return;
    }
    if (tipVal > 0 && hasOrders && !tipToUserId) {
      toast.error(t("tables.settleTipInvalid"));
      return;
    }
    setSettling(null);
    setSettlingBusy(true);
    const res = await apiPost<SettleTableResult>(`/api/tenant/tables/${target.id}/settle`, {
      paymentMethod,
      ...(tipVal > 0 && hasOrders
        ? { tipAmount: Math.round(tipVal * 100) / 100, tipToUserId }
        : {}),
    });
    setSettlingBusy(false);
    if (res.ok && res.data) {
      if (res.data.settledOrders > 0) {
        toast.success(
          t("tables.settledToast", { number: target.number, count: res.data.settledOrders })
        );
        // #55 — the tip recorded with this settlement.
        if (res.data.tip) {
          toast.success(
            t("tables.settledTipToast", {
              amount: formatMoney(res.data.tip.amount, currency, lang),
              name: res.data.tip.waiterName,
            })
          );
        }
        // Phase 8 — points the checked-in loyalty member just earned.
        if (res.data.loyaltyAccrual) {
          toast.success(
            t("tables.loyaltyAccruedToast", {
              points: res.data.loyaltyAccrual.points,
              name: res.data.loyaltyAccrual.memberName,
            })
          );
        }
        // Auto-print the PAID bill when the tenant asked for it — the payload
        // carries the bill exactly as it was settled (real DB data).
        if (settings?.autoPrintOnSettle) {
          printHtml(
            buildTableBillHtml(
              res.data.bill,
              lang,
              tenant?.name ?? "",
              res.data.loyaltyAccrual
                ? {
                    memberName: res.data.loyaltyAccrual.memberName,
                    points: res.data.loyaltyAccrual.points,
                  }
                : null
            )
          );
        }
      } else {
        // Ghost-cart recovery: only the abandoned shared cart was cleared.
        toast.success(t("tables.tableClearedToast", { number: target.number }));
      }
      setBillDialogTable(null);
      void refresh();
    } else if (res.status === 400) {
      toast.error(t("tables.settleNothing"));
    } else {
      toast.error(res.error ?? t("tables.settleFailed"));
    }
  }

  /* ------------------------------ render ------------------------------ */

  return (
    <section aria-labelledby="tables-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="tables-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <QrCode className="h-6 w-6 text-primary" aria-hidden="true" /> {t("tables.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("tables.sub")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RefreshButton onClick={refresh} loading={refreshing} />
          <Button variant="outline" className="gap-2" onClick={() => void printAllQrs()}>
            <Printer className="h-4 w-4" /> {t("tables.printAll")}
          </Button>
          {canWrite ? (
            <Button className="gap-2" onClick={openAdd}>
              {t("tables.add")}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-52 w-full rounded-xl" />
          ))}
        </div>
      ) : tables.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <QrCode className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{t("tables.empty")}</p>
            {canWrite ? (
              <Button variant="outline" size="sm" onClick={openAdd}>
                {t("tables.add")}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <div className="custom-scrollbar grid max-h-[70vh] grid-cols-1 gap-4 overflow-y-auto pb-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tables.map((table) => {
            const hasBill = table.bill.orderCount > 0;
            const hasCart = table.bill.cartQty > 0;
            return (
              <Card
                key={table.id}
                className={cn(
                  "border-border/80 shadow-sm transition-opacity",
                  !table.isActive && "opacity-70"
                )}
              >
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-3xl font-extrabold tabular-nums leading-none text-primary">
                        {table.number}
                      </p>
                      <p className="mt-1.5 truncate text-xs text-muted-foreground">
                        {table.label ?? t("common.tableN", { number: table.number })}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQrTable(table)}
                      className="shrink-0 rounded-lg border bg-white p-1 transition-transform hover:scale-105"
                      aria-label={t("tables.viewQrAria", { number: table.number })}
                    >
                      {/* QR is always dark-on-white for scannability */}
                      <img
                        src={table.qrDataUrl}
                        alt={t("tables.viewQrAria", { number: table.number })}
                        className="h-14 w-14"
                      />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant="outline"
                      className={cn(
                        "font-medium",
                        table.isActive
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-border bg-muted text-muted-foreground"
                      )}
                    >
                      {table.isActive ? t("tables.active") : t("tables.inactive")}
                    </Badge>
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("tables.seatsUnit", { count: table.seats })}
                    </span>
                  </div>

                  {/* Live bill status — unpaid orders + shared cart of this table */}
                  <div className="space-y-1.5 rounded-lg border bg-muted/30 p-2.5 text-xs">
                    {hasBill ? (
                      <button
                        type="button"
                        onClick={() => openBill(table)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-1 py-0.5 text-start transition-colors hover:bg-muted"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-400">
                          <ReceiptText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {t("tables.openBill")} ·{" "}
                            <span className="tabular-nums">{table.bill.orderCount}</span>
                          </span>
                        </span>
                        <span className="shrink-0 font-bold tabular-nums">
                          {formatMoney(table.bill.totalDue, currency, lang)}
                        </span>
                      </button>
                    ) : (
                      <p className="flex items-center gap-1.5 px-1 py-0.5 font-medium text-muted-foreground">
                        <span
                          className="size-1.5 rounded-full bg-emerald-500"
                          aria-hidden="true"
                        />
                        {t("tables.billFree")}
                      </p>
                    )}
                    {hasCart ? (
                      <p className="flex items-center gap-1.5 px-1 py-0.5 text-muted-foreground">
                        <ShoppingBag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {t("tables.cartInProgress", { count: table.bill.cartQty })}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-1 border-t pt-3">
                    {(hasBill || hasCart) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="gap-1.5"
                        onClick={() => openBill(table)}
                        disabled={settlingBusy && settling?.id === table.id}
                      >
                        <ReceiptText className="h-3.5 w-3.5" /> {t("tables.viewBill")}
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => setQrTable(table)}
                    >
                      <QrCode className="h-3.5 w-3.5" /> {t("tables.viewQr")}
                    </Button>
                    {canWrite ? (
                      <>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          onClick={() => openEdit(table)}
                          aria-label={t("tables.editAria", { number: table.number })}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleting(table)}
                          aria-label={t("tables.deleteAria", { number: table.number })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ── Add table dialog ─────────────────────────────────────────────── */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("tables.addTitle")}</DialogTitle>
            <DialogDescription>{t("tables.addDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitAdd} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="table-number">{t("tables.number")}</Label>
                <Input
                  id="table-number"
                  type="number"
                  min="1"
                  max="9999"
                  step="1"
                  dir="ltr"
                  value={addForm.number}
                  onChange={(e) => setAddForm((f) => ({ ...f, number: e.target.value }))}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="table-seats">{t("tables.seats")}</Label>
                <Input
                  id="table-seats"
                  type="number"
                  min="1"
                  max="50"
                  step="1"
                  dir="ltr"
                  value={addForm.seats}
                  onChange={(e) => setAddForm((f) => ({ ...f, seats: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="table-label">{t("tables.labelOptional")}</Label>
              <Input
                id="table-label"
                placeholder={t("tables.labelPlaceholder")}
                maxLength={30}
                value={addForm.label}
                onChange={(e) => setAddForm((f) => ({ ...f, label: e.target.value }))}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={addSubmitting}>
                {addSubmitting ? t("common.saving") : t("tables.add")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Edit table dialog ────────────────────────────────────────────── */}
      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("tables.editTitle", { number: editing?.number ?? "" })}</DialogTitle>
            <DialogDescription>{t("tables.editDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitEdit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="edit-table-label">{t("tables.labelOptional")}</Label>
              <Input
                id="edit-table-label"
                placeholder={t("tables.labelPlaceholder")}
                maxLength={30}
                value={editForm.label}
                onChange={(e) => setEditForm((f) => ({ ...f, label: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-table-seats">{t("tables.seats")}</Label>
              <Input
                id="edit-table-seats"
                type="number"
                min="1"
                max="50"
                step="1"
                dir="ltr"
                value={editForm.seats}
                onChange={(e) => setEditForm((f) => ({ ...f, seats: e.target.value }))}
              />
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <Label htmlFor="edit-table-active" className="text-sm font-medium">
                {editForm.isActive ? t("tables.active") : t("tables.inactive")}
              </Label>
              <Switch
                id="edit-table-active"
                checked={editForm.isActive}
                onCheckedChange={(v) => setEditForm((f) => ({ ...f, isActive: v }))}
              />
            </div>
            {/* NOTE: QR codes are DETERMINISTIC (`/?cafe=<slug>&table=<N>`) —
                they are a pure function of the café slug + table number, so
                there is no token to regenerate. Reprinting always yields the
                identical URL. */}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={editSubmitting}>
                {editSubmitting ? t("common.saving") : t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── BILL dialog: itemized, real-time breakdown of the table's orders ── */}
      <Dialog open={Boolean(billDialogTable)} onOpenChange={(open) => !open && setBillDialogTable(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <ReceiptText className="h-5 w-5 text-primary" aria-hidden="true" />
              {t("tables.billTitle", { number: billDialogTable?.number ?? "" })}
              {bill ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
                  {t("tables.liveBill")}
                </span>
              ) : null}
            </DialogTitle>
            <DialogDescription>
              {bill?.session
                ? t("tables.billOpenedAt", { time: formatTime(bill.session.openedAt, lang) })
                : t("tables.billHint")}
            </DialogDescription>
          </DialogHeader>

          {billError ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{billError}</span>
                {billDialogTable ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void fetchBill(billDialogTable)}
                  >
                    {t("common.tryAgain")}
                  </Button>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : billLoading && !bill ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : bill ? (
            <div className="space-y-4">
              <div className="custom-scrollbar max-h-[38vh] space-y-3 overflow-y-auto pe-1 sm:max-h-[52vh]">
                {bill.orders.length === 0 && bill.cart.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center">
                    <ReceiptText className="h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
                    <p className="text-sm text-muted-foreground">{t("tables.billEmpty")}</p>
                  </div>
                ) : null}

                {bill.orders.map((order) => (
                  <div key={order.id} className="rounded-xl border bg-card p-3.5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold tabular-nums">#{order.orderNumber}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatTime(order.createdAt, lang)}
                        </span>
                      </div>
                      <OrderStatusBadge status={order.status} />
                    </div>
                    <Separator className="my-2.5" />
                    <div className="space-y-1.5">
                      {order.items.map((item, index) => (
                        <div key={`${order.id}-${index}`} className="flex items-start justify-between gap-3 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="tabular-nums font-medium">{item.qty}×</span>{" "}
                            {pick(item, "name")}
                            {item.notes ? (
                              <span className="block text-xs italic text-muted-foreground">
                                {item.notes}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {formatMoney(item.qty * item.price, bill.currency, lang)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <Separator className="my-2.5" />
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{t("tables.billSubtotal")}</span>
                      <span className="tabular-nums">
                        {formatMoney(order.subtotal, bill.currency, lang)}
                      </span>
                    </div>
                  </div>
                ))}

                {/* Shared cart lines — not sent to the kitchen yet */}
                {bill.cart.length > 0 ? (
                  <div className="rounded-xl border border-dashed bg-muted/30 p-3.5">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                      <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("tables.billCartSection")}
                    </p>
                    <div className="mt-2 space-y-1">
                      {bill.cart.map((line) => (
                        <div key={line.id} className="flex items-center justify-between gap-3 text-sm">
                          <span className="min-w-0 flex-1 truncate">
                            <span className="tabular-nums font-medium">{line.qty}×</span>{" "}
                            {pick(line, "name")}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {formatMoney(line.qty * line.price, bill.currency, lang)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Live totals — computed server-side from the database rows */}
              <div className="space-y-1.5 rounded-xl border bg-card p-3.5 text-sm">
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>{t("tables.billSubtotal")}</span>
                  <span className="tabular-nums">
                    {formatMoney(
                      bill.totals.discount > 0 ? bill.totals.itemsSubtotal : bill.totals.subtotal,
                      bill.currency,
                      lang
                    )}
                  </span>
                </div>
                {bill.totals.discount > 0 ? (
                  <div className="flex items-center justify-between font-medium text-emerald-600 dark:text-emerald-400">
                    <span>{t("tables.billLoyaltyDiscount")}</span>
                    <span className="tabular-nums">
                      −{formatMoney(bill.totals.discount, bill.currency, lang)}
                    </span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>{t("tables.billTax", { rate: bill.taxRate })}</span>
                  <span className="tabular-nums">
                    {formatMoney(bill.totals.taxAmount, bill.currency, lang)}
                  </span>
                </div>
                <Separator />
                <div className="flex items-center justify-between text-base font-bold">
                  <span>{t("tables.billTotal")}</span>
                  <span className="tabular-nums">
                    {formatMoney(bill.totals.total, bill.currency, lang)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("tables.billItemsCount", { count: bill.totals.itemCount })}
                </p>
                {bill.loyaltyMember ? (
                  <p className="flex items-center gap-1.5 rounded-lg bg-primary/5 px-2 py-1.5 text-xs font-medium text-primary">
                    <Gift className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {t("tables.billLoyaltyMember", { name: bill.loyaltyMember.name })}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2"
                  disabled={billLoading || bill.orders.length === 0}
                  onClick={() => billDialogTable && void fetchBill(billDialogTable)}
                >
                  {billLoading ? t("common.loading") : t("tables.refreshBill")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2"
                  disabled={bill.orders.length === 0}
                  onClick={() => printBill(bill)}
                >
                  <Printer className="h-4 w-4" /> {t("tables.printBill")}
                </Button>
                {canSettle && bill.orders.length > 0 ? (
                  <Button
                    type="button"
                    className="gap-2"
                    disabled={settlingBusy}
                    onClick={() => {
                      setPaymentMethod("CASH");
                      setTipAmount("");
                      setTipToUserId(
                        userId && waiters.some((w) => w.id === userId) ? userId : ""
                      );
                      setSettling(billDialogTable);
                    }}
                  >
                    <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                    {t("tables.settleBill")}
                  </Button>
                ) : null}
                {/* Ghost-cart recovery: a sitting with only an abandoned shared
                    cart (no orders) can still be reset by staff. */}
                {canSettle && bill.orders.length === 0 && bill.cart.length > 0 ? (
                  <Button
                    type="button"
                    variant="destructive"
                    className="gap-2"
                    disabled={settlingBusy}
                    onClick={() => {
                      setTipAmount("");
                      setTipToUserId("");
                      setSettling(billDialogTable);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    {t("tables.clearTable")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ── Settle confirm (payment method) ──────────────────────────────── */}
      <AlertDialog open={Boolean(settling)} onOpenChange={(open) => !open && setSettling(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {settling && bill && bill.orders.length === 0
                ? t("tables.clearTitle", { number: settling?.number ?? "" })
                : t("tables.settleTitle", { number: settling?.number ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {bill && bill.cart.length > 0
                ? t("tables.settleCartWarning", {
                    count: bill.cart.reduce((sum, line) => sum + line.qty, 0),
                  })
                : t("tables.settleDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {bill && bill.orders.length > 0 ? (
            <div className="space-y-2.5">
              <p id="settle-table-payment-label" className="text-sm font-medium">
                {t("orders.paymentMethod")}
              </p>
              <RadioGroup
                value={paymentMethod}
                onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}
                aria-labelledby="settle-table-payment-label"
                className="grid gap-2 sm:grid-cols-3"
              >
                {PAYMENT_METHODS.map((m) => (
                  <Label
                    key={m}
                    htmlFor={`settle-table-pm-${m}`}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border p-3 font-normal transition-colors has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10 has-[[data-state=checked]]:font-medium"
                  >
                    <RadioGroupItem id={`settle-table-pm-${m}`} value={m} />
                    {t(`payment.${m.toLowerCase()}`)}
                  </Label>
                ))}
              </RadioGroup>
              {/* #55 — optional tip, attributed to the waiter who served the sitting. */}
              <div className="space-y-2.5 pt-1">
                <div>
                  <Label htmlFor="settle-tip-amount" className="text-sm font-medium">
                    <span className="flex items-center gap-1.5">
                      <Coins
                        className="size-3.5 text-amber-600 dark:text-amber-400"
                        aria-hidden="true"
                      />
                      {t("tables.settleTipLabel")}
                    </span>
                  </Label>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {t("tables.settleTipHint")}
                  </p>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <Input
                    id="settle-tip-amount"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.5"
                    placeholder="0.00"
                    value={tipAmount}
                    onChange={(e) => setTipAmount(e.target.value)}
                  />
                  <Select value={tipToUserId} onValueChange={setTipToUserId}>
                    <SelectTrigger id="settle-tip-waiter" aria-label={t("tables.settleTipTo")}>
                      <SelectValue placeholder={t("tables.settleTipPick")} />
                    </SelectTrigger>
                    <SelectContent>
                      {waiters.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={settlingBusy} onClick={() => void confirmSettle()}>
              {settlingBusy ? t("common.saving") : t("tables.settleAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── QR dialog ────────────────────────────────────────────────────── */}
      <Dialog open={Boolean(qrTable)} onOpenChange={(open) => !open && setQrTable(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("tables.qrTitle", { number: qrTable?.number ?? "" })}</DialogTitle>
            <DialogDescription>{t("tables.qrHint")}</DialogDescription>
          </DialogHeader>
          {qrTable ? (
            <div className="space-y-4">
              <div className="flex justify-center rounded-xl border bg-white p-4">
                <img
                  src={qrTable.qrDataUrl}
                  alt={t("tables.qrTitle", { number: qrTable.number })}
                  className="h-56 w-56"
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">{t("tables.menuUrl")}</p>
                <div className="flex items-center gap-2">
                  <code
                    className="custom-scrollbar min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border bg-muted/50 px-2.5 py-2 text-xs"
                    dir="ltr"
                  >
                    {qrTable.menuUrl}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => void copyMenuUrl(qrTable.menuUrl)}
                    aria-label={t("common.copy")}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" className="gap-2" onClick={() => printTicket(qrTable)}>
                  <Printer className="h-4 w-4" /> {t("tables.printTicket")}
                </Button>
                <Button type="button" className="gap-2" asChild>
                  <a href={qrTable.qrDataUrl} download={`cafepulse-table-${qrTable.number}.png`}>
                    <Download className="h-4 w-4" /> {t("tables.downloadPng")}
                  </a>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ── Delete confirm ───────────────────────────────────────────────── */}
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("tables.deleteTitle", { number: deleting?.number ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("tables.deleteDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void confirmDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
