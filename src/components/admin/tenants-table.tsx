"use client";

import { useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, Copy, Eye, Loader2, Plus, RotateCcw, Search, ShieldCheck } from "lucide-react";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { OrderStatusBadge, TenantStatusBadge, UserRoleBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiGet, apiPatch, apiPost } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { PLANS, type AdminTenantDetail, type AdminTenantRow, type Plan, type TenantStatus } from "@/lib/types";

const PLAN_LABEL_KEYS: Record<Plan, string> = {
  FREE: "status.plan.free",
  PRO: "status.plan.pro",
  ENTERPRISE: "status.plan.enterprise",
};

const STATUS_FILTER_OPTIONS: (TenantStatus | "ALL")[] = [
  "ALL",
  "PENDING_VERIFICATION",
  "TRIAL",
  "ACTIVE",
  "SUSPENDED",
];

const STATUS_FILTER_KEYS: Record<TenantStatus | "ALL", string> = {
  ALL: "tenants.filterAll",
  PENDING_VERIFICATION: "status.tenant.pendingVerification",
  TRIAL: "status.tenant.trial",
  ACTIVE: "status.tenant.active",
  SUSPENDED: "status.tenant.suspended",
};

export function TenantsTable() {
  const { t, lang } = useI18n();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TenantStatus | "ALL">("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdminTenantDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState<AdminTenantRow | null>(null);
  const [activateTarget, setActivateTarget] = useState<AdminTenantRow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createResult, setCreateResult] = useState<{ tenant: AdminTenantRow["name"]; ownerEmail: string; tempPassword: string } | null>(null);

  // Debounced search — the state update happens inside the timer callback (async),
  // never synchronously inside the effect body.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query]);

  const { data, error, loading, refreshing, refresh, setData } = useApiData<{ tenants: AdminTenantRow[] }>(
    debouncedQuery ? `/api/admin/tenants?q=${encodeURIComponent(debouncedQuery)}` : "/api/admin/tenants",
    t("tenants.loadError")
  );
  const allRows = data?.tenants ?? [];
  const pendingCount = useMemo(
    () => allRows.filter((r) => r.status === "PENDING_VERIFICATION").length,
    [allRows]
  );
  // Pending-verification workspaces surface FIRST — they await the one-click
  // "Activate Workspace" clearance — then the rest keep the server order.
  const rows = useMemo(() => {
    const filtered = statusFilter === "ALL" ? allRows : allRows.filter((r) => r.status === statusFilter);
    return [...filtered].sort((a, b) => {
      if (a.status === "PENDING_VERIFICATION" && b.status !== "PENDING_VERIFICATION") return -1;
      if (b.status === "PENDING_VERIFICATION" && a.status !== "PENDING_VERIFICATION") return 1;
      return 0;
    });
  }, [allRows, statusFilter]);

  const setRows = (updater: (prev: AdminTenantRow[]) => AdminTenantRow[]) => {
    setData((prev) => (prev ? { tenants: updater(prev.tenants) } : prev));
  };

  async function applyAction(row: AdminTenantRow, action: "activate" | "suspend" | "trial" | "set-plan", plan?: Plan) {
    if (busyId) return;
    setBusyId(row.id);
    const res = await apiPatch<{ tenant: { id: string; status: TenantStatus; plan: Plan } }>(`/api/admin/tenants/${row.id}`, { action, plan });
    setBusyId(null);
    if (res.ok && res.data) {
      // The server response is the source of truth — activation from pending
      // flips the workspace to TRIAL with a fresh 14-day window.
      setRows((prev) =>
        prev.map((r) => (r.id === row.id ? { ...r, status: res.data!.tenant.status, plan: plan ?? r.plan } : r))
      );
      const wasPending = row.status === "PENDING_VERIFICATION";
      const planLabel = plan ? t(PLAN_LABEL_KEYS[plan]) : "";
      const messages: Record<string, string> = {
        activate: wasPending
          ? t("tenants.workspaceActivatedToast", { name: row.name })
          : t("tenants.reactivatedToast", { name: row.name }),
        suspend: t("tenants.suspendedToast", { name: row.name }),
        trial: t("tenants.trialToast", { name: row.name }),
        "set-plan": t("tenants.planToast", { name: row.name, plan: planLabel }),
      };
      toast.success(messages[action === "set-plan" ? "set-plan" : action]);
    } else {
      toast.error(res.error ?? t("tenants.actionFailed"));
    }
  }

  async function openDetail(row: AdminTenantRow) {
    setDetailLoading(true);
    setDetail({
      tenant: row,
      users: [],
      menuCount: 0,
      recentOrders: [],
    });
    const res = await apiGet<AdminTenantDetail>(`/api/admin/tenants/${row.id}`);
    if (res.ok && res.data) {
      setDetail(res.data);
    } else {
      toast.error(res.error ?? t("tenants.detailFailed"));
      setDetail(null);
    }
    setDetailLoading(false);
  }

  return (
    <section aria-labelledby="tenants-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="tenants-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
            {t("tenants.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("tenants.sub")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RefreshButton onClick={refresh} loading={refreshing} />
          <Button
            className="gap-2"
            onClick={() => {
              setCreateResult(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> {t("tenants.create")}
          </Button>
        </div>
      </div>

      {/* #54 — pending verification banner: workspaces awaiting the
          one-click "Activate Workspace" clearance. */}
      {pendingCount > 0 ? (
        <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-amber-900 dark:text-amber-200">
            <span className="text-sm font-medium">
              {t("tenants.pendingBanner", { count: String(pendingCount) })}
            </span>
            {statusFilter !== "PENDING_VERIFICATION" ? (
              <Button
                variant="outline"
                size="sm"
                className="h-7 border-amber-500/50 bg-background hover:bg-amber-500/10"
                onClick={() => setStatusFilter("PENDING_VERIFICATION")}
              >
                {t("tenants.reviewPending")}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            placeholder={t("tenants.searchPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="ps-9"
            aria-label={t("tenants.searchAria")}
          />
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as TenantStatus | "ALL")}>
          <SelectTrigger className="w-44" aria-label={t("tenants.filterAria")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_FILTER_OPTIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {option === "PENDING_VERIFICATION"
                  ? `${t(STATUS_FILTER_KEYS[option])}${pendingCount > 0 ? ` (${pendingCount})` : ""}`
                  : t(STATUS_FILTER_KEYS[option])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={refresh}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="border-border/80 shadow-sm">
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Search className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">
                {query ? t("tenants.noMatch", { query }) : t("tenants.empty")}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-180 text-sm">
                <thead>
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-6 py-3.5 font-medium">{t("tenants.colCafe")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("tenants.colOwner")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("common.plan")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("common.status")}</th>
                    <th className="px-4 py-3.5 text-end font-medium">{t("tenants.colUsers")}</th>
                    <th className="px-4 py-3.5 text-end font-medium">{t("tenants.colOrders")}</th>
                    <th className="px-4 py-3.5 text-end font-medium">{t("tenants.colRevenue")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("tenants.colJoined")}</th>
                    <th className="px-6 py-3.5 text-end font-medium">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                      <td className="px-6 py-3.5">
                        <p className="font-semibold">{row.name}</p>
                        <p className="text-xs text-muted-foreground" dir="ltr">
                          /{row.slug}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-medium">{row.ownerName}</p>
                        <p className="text-xs text-muted-foreground" dir="ltr">
                          {row.ownerEmail}
                        </p>
                      </td>
                      <td className="px-4 py-3.5">
                        <Select
                          value={row.plan}
                          onValueChange={(v) => applyAction(row, "set-plan", v as Plan)}
                          disabled={busyId === row.id}
                        >
                          <SelectTrigger className="h-8 w-32" aria-label={t("tenants.planAria", { name: row.name })}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {PLANS.map((p) => (
                              <SelectItem key={p} value={p}>
                                {t(PLAN_LABEL_KEYS[p])}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </td>
                      <td className="px-4 py-3.5">
                        <TenantStatusBadge status={row.status} />
                      </td>
                      <td className="px-4 py-3.5 text-end">{formatNumber(row.userCount, lang)}</td>
                      <td className="px-4 py-3.5 text-end">{formatNumber(row.orderCount, lang)}</td>
                      <td className="px-4 py-3.5 text-end font-medium">
                        {formatMoney(row.revenue, "USD", lang, { compact: true })}
                      </td>
                      <td className="px-4 py-3.5 text-muted-foreground">{formatDate(row.createdAt, lang)}</td>
                      <td className="px-6 py-3.5">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openDetail(row)}
                            aria-label={t("tenants.viewAria", { name: row.name })}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          {row.status === "PENDING_VERIFICATION" ? (
                            // #54 — one-click "Activate Workspace": clears
                            // the pending verification and starts the full
                            // 14-day trial window.
                            <Button
                              size="sm"
                              onClick={() => setActivateTarget(row)}
                              disabled={busyId === row.id}
                              className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-emerald-950 dark:hover:bg-emerald-400"
                            >
                              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                              {t("tenants.activateWorkspace")}
                            </Button>
                          ) : row.status === "SUSPENDED" ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => applyAction(row, "activate")}
                              disabled={busyId === row.id}
                              aria-label={t("tenants.reactivateAria", { name: row.name })}
                              className="text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setSuspendTarget(row)}
                              disabled={busyId === row.id}
                              aria-label={t("tenants.suspendAria", { name: row.name })}
                              className="text-red-600 hover:text-red-700 dark:text-red-400"
                            >
                              <Ban className="h-4 w-4" />
                            </Button>
                          )}
                          {row.status !== "TRIAL" && row.status !== "PENDING_VERIFICATION" ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => applyAction(row, "trial")}
                              disabled={busyId === row.id}
                              aria-label={t("tenants.trialAria", { name: row.name })}
                              className="text-muted-foreground"
                            >
                              <RotateCcw className="h-4 w-4" />
                            </Button>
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

      {/* #54 — Activate Workspace confirmation (pending verification). */}
      <AlertDialog open={Boolean(activateTarget)} onOpenChange={(open) => !open && setActivateTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("tenants.activateTitle", { name: activateTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("tenants.activateDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-emerald-950 dark:hover:bg-emerald-400"
              onClick={() => {
                if (activateTarget) applyAction(activateTarget, "activate");
                setActivateTarget(null);
              }}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {t("tenants.activateConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Suspend confirmation */}
      <AlertDialog open={Boolean(suspendTarget)} onOpenChange={(open) => !open && setSuspendTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("tenants.suspendTitle", { name: suspendTarget?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("tenants.suspendDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (suspendTarget) applyAction(suspendTarget, "suspend");
                setSuspendTarget(null);
              }}
            >
              {t("tenants.suspendAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Tenant detail dialog */}
      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {detail?.tenant.name}
              {detail ? <TenantStatusBadge status={detail.tenant.status} /> : null}
            </DialogTitle>
            <DialogDescription>
              {t("tenants.ownerJoined", {
                name: detail?.tenant.ownerName ?? "",
                email: detail?.tenant.ownerEmail ?? "",
                date: detail ? formatDate(detail.tenant.createdAt, lang) : "",
              })}
            </DialogDescription>
          </DialogHeader>
          {detailLoading || !detail ? (
            <div className="space-y-3 py-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-lg border p-3">
                  <p className="text-lg font-bold">{detail.users.length}</p>
                  <p className="text-xs text-muted-foreground">{t("tenants.usersUnit")}</p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-lg font-bold">{detail.menuCount}</p>
                  <p className="text-xs text-muted-foreground">{t("tenants.menuItemsUnit")}</p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-lg font-bold">
                    {formatMoney(detail.tenant.revenue, "USD", lang, { compact: true })}
                  </p>
                  <p className="text-xs text-muted-foreground">{t("tenants.colRevenue")}</p>
                </div>
              </div>

              <div>
                <p className="mb-2 text-sm font-semibold">{t("nav.team")}</p>
                <ul className="space-y-2">
                  {detail.users.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{u.name}</p>
                        <p className="truncate text-xs text-muted-foreground" dir="ltr">
                          {u.email}
                        </p>
                      </div>
                      <UserRoleBadge role={u.role} />
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <p className="mb-2 text-sm font-semibold">{t("overview.recentOrders")}</p>
                {detail.recentOrders.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("tenants.noOrders")}</p>
                ) : (
                  <ul className="space-y-2">
                    {detail.recentOrders.map((o) => (
                      <li key={o.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium">
                            #{o.orderNumber} · {o.customerName}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {o.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="text-sm font-semibold">{formatMoney(o.total, "USD", lang)}</span>
                          <OrderStatusBadge status={o.status} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Create tenant dialog */}
      <CreateTenantDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={() => refresh()} result={createResult} setResult={setCreateResult} />
    </section>
  );
}

function CreateTenantDialog({
  open,
  onOpenChange,
  onCreated,
  result,
  setResult,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
  result: { tenant: string; ownerEmail: string; tempPassword: string } | null;
  setResult: (r: { tenant: string; ownerEmail: string; tempPassword: string } | null) => void;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState({ cafeName: "", ownerName: "", ownerEmail: "", plan: "FREE" });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const res = await apiPost<{ tenant: { name: string }; ownerEmail: string; tempPassword: string }>("/api/admin/tenants", form);
    setSubmitting(false);
    if (res.ok && res.data) {
      setResult({
        tenant: res.data.tenant.name,
        ownerEmail: res.data.ownerEmail,
        tempPassword: res.data.tempPassword,
      });
      setForm({ cafeName: "", ownerName: "", ownerEmail: "", plan: "FREE" });
      onCreated();
      toast.success(t("tenants.createdToast", { name: res.data.tenant.name }));
    } else {
      setError(res.error ?? t("tenants.createFailed"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) setResult(null); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("tenants.createTitle")}</DialogTitle>
          <DialogDescription>{t("tenants.createDesc")}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4">
            <Alert className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>
                <p className="font-semibold">{t("tenants.readyTitle", { name: result.tenant })}</p>
                <p className="mt-1 text-emerald-700/90 dark:text-emerald-400/90">
                  {t("tenants.readyOwner", { email: result.ownerEmail })}
                </p>
              </AlertDescription>
            </Alert>
            <div className="rounded-lg border bg-muted/50 p-3">
              <p className="text-xs font-medium text-muted-foreground">{t("tenants.tempPasswordLabel")}</p>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <code className="rounded bg-background px-2 py-1 font-mono text-sm" dir="ltr">
                  {result.tempPassword}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => {
                    navigator.clipboard?.writeText(result.tempPassword).then(
                      () => toast.success(t("tenants.copiedToast")),
                      () => toast.error(t("tenants.copyFailedToast"))
                    );
                  }}
                >
                  <Copy className="h-3.5 w-3.5" /> {t("common.copy")}
                </Button>
              </div>
            </div>
            <DialogFooter className="flex-row">
              <Button variant="outline" onClick={() => { onOpenChange(false); setResult(null); }}>
                {t("common.close")}
              </Button>
              <Button
                onClick={() => {
                  setResult(null);
                  setForm({ cafeName: "", ownerName: "", ownerEmail: "", plan: "FREE" });
                }}
              >
                {t("tenants.createAnother")}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="create-cafe">{t("common.cafeName")}</Label>
              <Input id="create-cafe" placeholder={t("tenants.cafeNamePlaceholder")} value={form.cafeName} onChange={(e) => setForm((f) => ({ ...f, cafeName: e.target.value }))} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-owner">{t("common.ownerName")}</Label>
              <Input id="create-owner" placeholder={t("tenants.ownerNamePlaceholder")} value={form.ownerName} onChange={(e) => setForm((f) => ({ ...f, ownerName: e.target.value }))} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-email">{t("common.ownerEmail")}</Label>
              <Input id="create-email" type="email" placeholder={t("tenants.ownerEmailPlaceholder")} value={form.ownerEmail} onChange={(e) => setForm((f) => ({ ...f, ownerEmail: e.target.value }))} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="create-plan">{t("common.plan")}</Label>
              <Select value={form.plan} onValueChange={(v) => setForm((f) => ({ ...f, plan: v }))}>
                <SelectTrigger id="create-plan" aria-label={t("common.plan")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLANS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {t(p === "FREE" ? "status.plan.free" : p === "PRO" ? "status.plan.pro" : "status.plan.enterprise")}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={submitting} className="gap-2">
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> {t("tenants.creating")}
                  </>
                ) : (
                  t("tenants.createAction")
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
