"use client";

// Phase 2 settings view — café profile, currency & tax, auto-print switches.
// Editing is OWNER-only (the API enforces settings:write); managers and
// staff see the same form read-only with a note. Also surfaces the first
// table's digital-menu QR link for a quick preview.

import { useState } from "react";
import { ExternalLink, QrCode, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Bell } from "lucide-react";
import { RefreshButton } from "@/components/shared/refresh-button";
import { AccountSecurityCard } from "@/components/settings/account-security-card";
import { SubscriptionCard } from "@/components/settings/subscription-card";
import { WorkspaceResetCard } from "@/components/settings/workspace-reset-card";
import { apiPatch } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { useNotificationStore } from "@/store/notifications";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { CURRENCIES, type TableDTO, type TenantSettingsDTO } from "@/lib/types";

export function SettingsView() {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const isOwner = role === "OWNER";
  // Phase 9 (Admin Account Security) — password self-service is for owners &
  // managers; changing it revokes every session on all other devices
  // immediately. The master workspace reset (danger zone) is owner-only
  // (mirrored by the API).
  const canManagePassword = role === "OWNER" || role === "MANAGER";

  const { data, error, loading, refreshing, refresh, setData } = useApiData<{
    settings: TenantSettingsDTO;
  }>("/api/tenant/settings", t("settings.loadError"));

  const settings = data?.settings ?? null;
  // Personal alert-sound preference (per user/device — instant save, independent of the tenant form).
  const soundEnabled = useNotificationStore((state) => state.soundEnabled);
  const setSound = useNotificationStore((state) => state.setSound);
  // Editable draft keyed to the loaded settings object — when the server data
  // changes (refresh / save), any stale draft is discarded automatically.
  // (Avoids a setState-in-effect sync.)
  const [draft, setDraft] = useState<{ base: TenantSettingsDTO; value: TenantSettingsDTO } | null>(null);
  const form = draft && settings && draft.base === settings ? draft.value : settings;
  const [saving, setSaving] = useState(false);

  const update = (patch: Partial<TenantSettingsDTO>) => {
    if (!settings) return;
    setDraft((prev) => {
      const current = prev && prev.base === settings ? prev.value : settings;
      return { base: settings, value: { ...current, ...patch } };
    });
  };

  // First table's QR link — a quick way to preview the customer menu.
  const tablesData = useApiData<{ tables: TableDTO[] }>("/api/tenant/tables", t("tables.loadError"));
  const firstTable = tablesData.data?.tables?.[0] ?? null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !form) return;
    const name = form.name.trim();
    if (name.length < 2 || name.length > 60) {
      toast.error(t("settings.invalidName"));
      return;
    }
    const taxRate = Number(form.taxRate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 30) {
      toast.error(t("settings.invalidTax"));
      return;
    }
    const idleTableAlertMin = Number(form.idleTableAlertMin);
    if (!Number.isInteger(idleTableAlertMin) || idleTableAlertMin < 0 || idleTableAlertMin > 240) {
      toast.error(t("settings.invalidIdleAlert"));
      return;
    }
    const wasteAlertCost = Number(form.wasteAlertCost);
    if (!Number.isFinite(wasteAlertCost) || wasteAlertCost < 0 || wasteAlertCost > 100_000) {
      toast.error(t("settings.invalidWasteAlert"));
      return;
    }
    setSaving(true);
    const res = await apiPatch<{ settings: TenantSettingsDTO }>("/api/tenant/settings", {
      name,
      address: form.address?.trim() || null,
      phone: form.phone?.trim() || null,
      currency: form.currency,
      taxRate,
      autoPrintOnOrder: form.autoPrintOnOrder,
      autoPrintOnSettle: form.autoPrintOnSettle,
      idleTableAlertMin,
      wasteAlertCost,
      enableNewOrderAlerts: form.enableNewOrderAlerts ?? true,
    });
    setSaving(false);
    if (res.ok && res.data) {
      setData(res.data);
      toast.success(t("settings.savedToast"));
    } else {
      toast.error(res.error ?? t("settings.saveFailed"));
    }
  }

  return (
    <section aria-labelledby="settings-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="settings-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <Settings2 className="h-6 w-6 text-primary" aria-hidden="true" /> {t("settings.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("settings.sub")}</p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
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

      {!isOwner ? (
        <Alert>
          <AlertDescription>{t("settings.readOnlyNote")}</AlertDescription>
        </Alert>
      ) : null}

      {loading || !form ? (
        <div className="space-y-4">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : (
        <form onSubmit={save} className="space-y-6">
          {/* ── café profile ─────────────────────────────────────────────── */}
          <Card className="border-border/80 shadow-sm">
            <CardHeader className="pb-4">
              <CardTitle className="text-base">{t("settings.profile")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="settings-name">{t("settings.fieldName")}</Label>
                <Input
                  id="settings-name"
                  value={form.name}
                  maxLength={60}
                  disabled={!isOwner}
                  onChange={(e) => update({ name: e.target.value })}
                  required
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="settings-address">{t("settings.fieldAddress")}</Label>
                  <Input
                    id="settings-address"
                    placeholder={t("settings.addressPlaceholder")}
                    value={form.address ?? ""}
                    disabled={!isOwner}
                    onChange={(e) => update({ address: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="settings-phone">{t("settings.fieldPhone")}</Label>
                  <Input
                    id="settings-phone"
                    dir="ltr"
                    placeholder={t("settings.phonePlaceholder")}
                    value={form.phone ?? ""}
                    disabled={!isOwner}
                    onChange={(e) => update({ phone: e.target.value })}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* ── currency & tax ───────────────────────────────────────────── */}
          <Card className="border-border/80 shadow-sm">
            <CardHeader className="pb-4">
              <CardTitle className="text-base">{t("settings.money")}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="settings-currency">{t("settings.fieldCurrency")}</Label>
                <Select
                  value={form.currency}
                  disabled={!isOwner}
                  onValueChange={(v) => update({ currency: v })}
                >
                  <SelectTrigger id="settings-currency" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="settings-tax">{t("settings.fieldTaxRate")}</Label>
                <Input
                  id="settings-tax"
                  type="number"
                  min="0"
                  max="30"
                  step="0.5"
                  dir="ltr"
                  value={form.taxRate}
                  disabled={!isOwner}
                  onChange={(e) => update({ taxRate: Number(e.target.value) })}
                />
                <p className="text-xs text-muted-foreground">{t("settings.taxHint")}</p>
              </div>
            </CardContent>
          </Card>

          {/* ── auto printing ────────────────────────────────────────────── */}
          <Card className="border-border/80 shadow-sm">
            <CardHeader className="pb-4">
              <CardTitle className="text-base">{t("settings.printing")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <Label htmlFor="settings-print-order" className="text-sm font-medium">
                    {t("settings.autoPrintOnOrder")}
                  </Label>
                  <p className="text-xs text-muted-foreground">{t("settings.autoPrintOnOrderHint")}</p>
                </div>
                <Switch
                  id="settings-print-order"
                  checked={form.autoPrintOnOrder}
                  disabled={!isOwner}
                  onCheckedChange={(v) => update({ autoPrintOnOrder: v })}
                />
              </div>
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <Label htmlFor="settings-print-settle" className="text-sm font-medium">
                    {t("settings.autoPrintOnSettle")}
                  </Label>
                  <p className="text-xs text-muted-foreground">{t("settings.autoPrintOnSettleHint")}</p>
                </div>
                <Switch
                  id="settings-print-settle"
                  checked={form.autoPrintOnSettle}
                  disabled={!isOwner}
                  onCheckedChange={(v) => update({ autoPrintOnSettle: v })}
                />
              </div>
            </CardContent>
          </Card>

          {/* ── alerts & notifications ─────────────────────────────── */}
          <Card className="border-border/80 shadow-sm">
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("settings.notifications")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <Label htmlFor="settings-notif-sound" className="text-sm font-medium">
                    {t("settings.soundAlerts")}
                  </Label>
                  <p className="text-xs text-muted-foreground">{t("settings.soundAlertsHint")}</p>
                </div>
                <Switch
                  id="settings-notif-sound"
                  checked={soundEnabled}
                  onCheckedChange={(v) => void setSound(v)}
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
                <div>
                  <Label htmlFor="settings-notif-popup" className="text-sm font-medium">
                    تنبيهات الطلبات الجديدة
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    تفعيل النوافذ المنبثقة عند وصول طلبات جديدة.
                  </p>
                </div>
                <Switch
                  id="settings-notif-popup"
                  checked={form.enableNewOrderAlerts ?? true}
                  disabled={!isOwner}
                  onCheckedChange={(v) => update({ enableNewOrderAlerts: v })}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="settings-idle-alert">{t("settings.idleAlert")}</Label>
                  <Input
                    id="settings-idle-alert"
                    type="number"
                    min="0"
                    max="240"
                    step="5"
                    dir="ltr"
                    value={form.idleTableAlertMin}
                    disabled={!isOwner}
                    onChange={(e) => update({ idleTableAlertMin: Number(e.target.value) })}
                  />
                  <p className="text-xs text-muted-foreground">{t("settings.idleAlertHint")}</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="settings-waste-alert">{t("settings.wasteAlert")}</Label>
                  <Input
                    id="settings-waste-alert"
                    type="number"
                    min="0"
                    max="100000"
                    step="0.5"
                    dir="ltr"
                    value={form.wasteAlertCost}
                    disabled={!isOwner}
                    onChange={(e) => update({ wasteAlertCost: Number(e.target.value) })}
                  />
                  <p className="text-xs text-muted-foreground">{t("settings.wasteAlertHint")}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {isOwner ? (
            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? t("settings.saving") : t("common.save")}
              </Button>
            </div>
          ) : null}
        </form>
      )}

      {/* ── subscription & 14-day trial (Cash Plus) — owner only ──────── */}
      {isOwner ? <SubscriptionCard /> : null}

      {/* ── account security (Task 48) — owners & managers ─────────────── */}
      {canManagePassword ? <AccountSecurityCard /> : null}

      {/* ── danger zone: reset workspace data (Task 48) — owner only ─────── */}
      {isOwner && settings ? <WorkspaceResetCard cafeName={settings.name} /> : null}

      {/* ── demo table QR link ──────────────────────────────────────────── */}
      {!tablesData.loading && firstTable ? (
        <Card className="border-primary/30 bg-primary/5 shadow-sm">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <QrCode className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold">{t("settings.demoQrTitle")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("settings.demoQrHint")}</p>
              </div>
            </div>
            <Button variant="outline" className="gap-2" asChild>
              <a href={firstTable.menuUrl}>
                {t("settings.demoQrOpen", { number: firstTable.number })}
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}