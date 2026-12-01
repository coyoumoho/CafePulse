"use client";

// Loyalty & Rewards program view (Phase 8) — the staff half of the Digital
// Loyalty & Rewards program (OWNER + MANAGER via loyalty:read):
//
//   Overview — headline stats (members, points issued/redeemed, outstanding
//              balances, discounts granted), the accrual + guardrail settings
//              and the tier ladder.
//   Rewards  — the full rewards catalog with create/edit/toggle/delete
//              (loyalty:manage; trilingual names, percent/amount/free-item).
//   Members  — every loyalty member: tier, balance, lifetime points, visit
//              frequency, joined date + manual point adjustments.
//   History  — the audit-ready ledger: every accrual, redemption and manual
//              adjustment with its points and discount context.

import { useEffect, useMemo, useState } from "react";
import {
  BadgeCheck,
  Coins,
  Gauge,
  Gift,
  History,
  Loader2,
  Pencil,
  Phone,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  TrendingUp,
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
import { useAuthStore } from "@/store/auth";
import { can } from "@/lib/permissions";
import { useI18n } from "@/lib/i18n";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { formatDate, formatMoney } from "@/lib/format";
import { useApiData } from "@/lib/use-api-data";
import { RefreshButton } from "@/components/shared/refresh-button";
import { StatCard } from "@/components/shared/stat-card";
import { cn } from "@/lib/utils";
import type {
  LoyaltyMemberDTO,
  LoyaltyOverviewResponse,
  LoyaltyTransactionDTO,
  MenuItemDTO,
  RewardDTO,
  TenantSettingsDTO,
} from "@/lib/types";

type RewardTypeKey = RewardDTO["type"];

/* ------------------------------ reward form state ------------------------------ */

interface RewardForm {
  name: string;
  nameAr: string;
  nameFr: string;
  description: string;
  type: RewardTypeKey;
  value: string;
  maxDiscountAmount: string;
  menuItemId: string;
  pointsCost: string;
  minSubtotal: string;
  isActive: boolean;
}

const EMPTY_FORM: RewardForm = {
  name: "",
  nameAr: "",
  nameFr: "",
  description: "",
  type: "PERCENT_DISCOUNT",
  value: "10",
  maxDiscountAmount: "",
  menuItemId: "",
  pointsCost: "100",
  minSubtotal: "0",
  isActive: true,
};

function formFromReward(reward: RewardDTO): RewardForm {
  return {
    name: reward.name,
    nameAr: reward.nameAr ?? "",
    nameFr: reward.nameFr ?? "",
    description: reward.description ?? "",
    type: reward.type,
    value: String(reward.value ?? 0),
    maxDiscountAmount:
      reward.maxDiscountAmount != null ? String(reward.maxDiscountAmount) : "",
    menuItemId: reward.menuItemId ?? "",
    pointsCost: String(reward.pointsCost),
    minSubtotal: String(reward.minSubtotal),
    isActive: reward.isActive,
  };
}

function rewardPayload(form: RewardForm): Record<string, unknown> {
  return {
    name: form.name.trim(),
    nameAr: form.nameAr.trim() || null,
    nameFr: form.nameFr.trim() || null,
    description: form.description.trim() || null,
    type: form.type,
    value: Number(form.value || 0),
    maxDiscountAmount:
      form.type === "PERCENT_DISCOUNT" && form.maxDiscountAmount.trim()
        ? Number(form.maxDiscountAmount)
        : null,
    menuItemId: form.type === "FREE_ITEM" && form.menuItemId ? form.menuItemId : null,
    pointsCost: Number(form.pointsCost || 0),
    minSubtotal: Number(form.minSubtotal || 0),
    isActive: form.isActive,
  };
}

/* ------------------------------ the view ------------------------------ */

export function LoyaltyView() {
  const { t, lang, pick } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const tenant = useAuthStore((s) => s.tenant);
  const canManage = can(role, "loyalty:manage");

  const { data, error, loading, refreshing, refresh } = useApiData<LoyaltyOverviewResponse>(
    "/api/tenant/loyalty",
    t("loy.loadError")
  );

  /* -- currency (settings fetch, like the tables view) -- */
  const [settings, setSettings] = useState<TenantSettingsDTO | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/tenant/settings");
      if (!res.ok) return;
      const payload = (await res.json()) as { settings: TenantSettingsDTO };
      if (!cancelled) setSettings(payload.settings);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const currency = settings?.currency ?? "USD";

  /* -- menu items for FREE_ITEM reward targets -- */
  const [menuItems, setMenuItems] = useState<MenuItemDTO[]>([]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/tenant/menu");
      if (!res.ok) return;
      const payload = (await res.json()) as { items: MenuItemDTO[] };
      if (!cancelled) setMenuItems(payload.items);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* -- reward editor dialog -- */
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<RewardDTO | null>(null);
  const [form, setForm] = useState<RewardForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<RewardDTO | null>(null);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setEditorOpen(true);
  }

  function openEdit(reward: RewardDTO) {
    setEditing(reward);
    setForm(formFromReward(reward));
    setEditorOpen(true);
  }

  async function saveReward() {
    setSaving(true);
    try {
      const res = editing
        ? await apiPatch<{ reward: RewardDTO }>(`/api/tenant/loyalty/rewards/${editing.id}`, rewardPayload(form))
        : await apiPost<{ reward: RewardDTO }>("/api/tenant/loyalty/rewards", rewardPayload(form));
      if (res.ok && res.data) {
        toast.success(editing ? t("loy.rewardUpdated") : t("loy.rewardCreated"));
        setEditorOpen(false);
        await refresh();
      } else {
        toast.error(res.error ?? t("loy.rewardSaveFailed"));
      }
    } finally {
      setSaving(false);
    }
  }

  async function toggleReward(reward: RewardDTO, isActive: boolean) {
    const res = await apiPatch<{ reward: RewardDTO }>(
      `/api/tenant/loyalty/rewards/${reward.id}`,
      { isActive }
    );
    if (res.ok) {
      await refresh();
    } else {
      toast.error(res.error ?? t("loy.rewardSaveFailed"));
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    const target = deleting;
    setDeleting(null);
    const res = await apiDelete(`/api/tenant/loyalty/rewards/${target.id}`);
    if (res.ok) {
      toast.success(t("loy.rewardDeleted"));
      await refresh();
    } else {
      toast.error(res.error ?? t("loy.rewardDeleteFailed"));
    }
  }

  /* -- program settings -- */
  const [rateInput, setRateInput] = useState("");
  const [floorInput, setFloorInput] = useState("");
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (data && !settingsDirty) {
      setRateInput(String(data.settings.pointsPerUnit));
      setFloorInput(String(data.settings.marginFloorPct));
    }
  }, [data, settingsDirty]);

  async function saveSettings() {
    setSavingSettings(true);
    try {
      const res = await apiPatch<{ settings: { pointsPerUnit: number; marginFloorPct: number } }>(
        "/api/tenant/loyalty/settings",
        { pointsPerUnit: Number(rateInput || 0), marginFloorPct: Number(floorInput || 0) }
      );
      if (res.ok && res.data) {
        toast.success(t("loy.settingsSaved"));
        setSettingsDirty(false);
        await refresh();
      } else {
        toast.error(res.error ?? t("loy.settingsSaveFailed"));
      }
    } finally {
      setSavingSettings(false);
    }
  }

  /* -- member point adjustment -- */
  const [adjusting, setAdjusting] = useState<LoyaltyMemberDTO | null>(null);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjustingBusy, setAdjustingBusy] = useState(false);

  async function saveAdjustment() {
    if (!adjusting) return;
    const delta = Number(adjustDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      toast.error(t("loy.adjustInvalid"));
      return;
    }
    setAdjustingBusy(true);
    try {
      const res = await apiPost<{ member: LoyaltyMemberDTO }>(
        `/api/tenant/loyalty/members/${adjusting.id}/adjust`,
        { delta, note: adjustNote.trim() || undefined }
      );
      if (res.ok && res.data) {
        toast.success(
          delta > 0
            ? t("loy.adjustedPlus", { points: delta, name: res.data.member.name })
            : t("loy.adjustedMinus", { points: Math.abs(delta), name: res.data.member.name })
        );
        setAdjusting(null);
        setAdjustDelta("");
        setAdjustNote("");
        await refresh();
      } else {
        toast.error(res.error ?? t("loy.adjustFailed"));
      }
    } finally {
      setAdjustingBusy(false);
    }
  }

  /* -- members search -- */
  const [memberQuery, setMemberQuery] = useState("");
  const members = data?.members ?? [];
  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
    );
  }, [members, memberQuery]);

  const stats = data?.stats;

  /* ------------------------------ render ------------------------------ */

  return (
    <section aria-labelledby="loyalty-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="loyalty-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <Gift className="h-6 w-6 text-primary" aria-hidden="true" /> {t("loy.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("loy.sub")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <RefreshButton onClick={refresh} loading={refreshing} />
          {canManage ? (
            <Button className="gap-2" onClick={openCreate}>
              <Plus className="h-4 w-4" /> {t("loy.addReward")}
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

      {loading || !data || !stats ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 w-full rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : (
        <Tabs defaultValue="overview" className="gap-5">
          <TabsList className="flex h-auto w-full flex-wrap gap-1 sm:w-auto">
            <TabsTrigger value="overview">{t("loy.tabOverview")}</TabsTrigger>
            <TabsTrigger value="rewards" className="gap-1.5">
              <Gift className="h-4 w-4" aria-hidden="true" />
              {t("loy.tabRewards")}
            </TabsTrigger>
            <TabsTrigger value="members" className="gap-1.5">
              <Users className="h-4 w-4" aria-hidden="true" />
              {t("loy.tabMembers")}
            </TabsTrigger>
            <TabsTrigger value="history" className="gap-1.5">
              <History className="h-4 w-4" aria-hidden="true" />
              {t("loy.tabHistory")}
            </TabsTrigger>
          </TabsList>

          {/* ── Overview ─────────────────────────────────────────────── */}
          <TabsContent value="overview" className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                icon={Users}
                label={t("loy.statMembers")}
                value={String(stats.memberCount)}
                sub={t("loy.statActiveRewards", { count: stats.activeRewards })}
              />
              <StatCard
                icon={TrendingUp}
                label={t("loy.statIssued")}
                value={String(stats.pointsIssued)}
                sub={t("loy.statAccruals", { count: stats.accrualCount })}
                iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              />
              <StatCard
                icon={Coins}
                label={t("loy.statRedeemed")}
                value={String(stats.pointsRedeemed)}
                sub={t("loy.statRedemptions", { count: stats.redemptionCount })}
                iconClassName="bg-amber-500/10 text-amber-600 dark:text-amber-400"
              />
              <StatCard
                icon={BadgeCheck}
                label={t("loy.statOutstanding")}
                value={String(stats.pointsOutstanding)}
                sub={t("loy.statDiscounts", {
                  amount: formatMoney(stats.discountTotal, currency, lang),
                })}
                iconClassName="bg-primary/10 text-primary"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {/* Program settings */}
              <Card className="border-border/80 shadow-sm">
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-center gap-2">
                    <Gauge className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                    <h3 className="text-sm font-bold">{t("loy.settingsTitle")}</h3>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="loy-rate">{t("loy.settingsRate")}</Label>
                    <Input
                      id="loy-rate"
                      type="number"
                      min={0}
                      max={100}
                      step={0.1}
                      value={rateInput}
                      disabled={!canManage || savingSettings}
                      onChange={(e) => {
                        setRateInput(e.target.value);
                        setSettingsDirty(true);
                      }}
                    />
                    <p className="text-xs text-muted-foreground">{t("loy.settingsRateHint")}</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="loy-floor">{t("loy.settingsFloor")}</Label>
                    <Input
                      id="loy-floor"
                      type="number"
                      min={0}
                      max={95}
                      step={0.5}
                      value={floorInput}
                      disabled={!canManage || savingSettings}
                      onChange={(e) => {
                        setFloorInput(e.target.value);
                        setSettingsDirty(true);
                      }}
                    />
                    <p className="text-xs text-muted-foreground">{t("loy.settingsFloorHint")}</p>
                  </div>
                  {canManage ? (
                    <Button
                      className="gap-2"
                      disabled={!settingsDirty || savingSettings}
                      onClick={() => void saveSettings()}
                    >
                      {savingSettings ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                      )}
                      {t("loy.settingsSave")}
                    </Button>
                  ) : null}
                </CardContent>
              </Card>

              {/* Tier ladder */}
              <Card className="border-border/80 shadow-sm">
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
                    <h3 className="text-sm font-bold">{t("loy.tierLadderTitle")}</h3>
                  </div>
                  <div className="space-y-2.5">
                    {(
                      [
                        { key: "BRONZE", threshold: 0, mult: 1, cls: "bg-amber-700/10 text-amber-800 dark:text-amber-300 border-amber-700/30" },
                        { key: "SILVER", threshold: 250, mult: 1.1, cls: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-400/40" },
                        { key: "GOLD", threshold: 750, mult: 1.25, cls: "bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border-yellow-500/40" },
                        { key: "PLATINUM", threshold: 2000, mult: 1.5, cls: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/40" },
                      ] as const
                    ).map((tier) => (
                      <div
                        key={tier.key}
                        className="flex items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-2.5"
                      >
                        <Badge variant="outline" className={cn("gap-1 font-semibold", tier.cls)}>
                          <Star className="h-3 w-3" aria-hidden="true" />
                          {t(`cloy.tier.${tier.key.toLowerCase()}`)}
                        </Badge>
                        <div className="flex items-center gap-3 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            {t("loy.tierThreshold", { points: tier.threshold })}
                          </span>
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 font-bold tabular-nums text-primary">
                            ×{tier.mult}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* ── Rewards ──────────────────────────────────────────────── */}
          <TabsContent value="rewards" className="space-y-4">
            {data.rewards.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
                  <Gift className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">{t("loy.noRewards")}</p>
                  {canManage ? (
                    <Button variant="outline" size="sm" onClick={openCreate}>
                      {t("loy.addReward")}
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ) : (
              <div className="custom-scrollbar max-h-[68vh] space-y-3 overflow-y-auto pb-1">
                {data.rewards.map((reward) => (
                  <Card
                    key={reward.id}
                    className={cn(
                      "border-border/80 shadow-sm transition-opacity",
                      !reward.isActive && "opacity-60"
                    )}
                  >
                    <CardContent className="flex flex-wrap items-start justify-between gap-4 p-4 sm:flex-nowrap">
                      <div className="flex min-w-0 gap-3.5">
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                          <Gift className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <p className="truncate font-semibold">{pick(reward, "name")}</p>
                            <Badge variant="outline" className="tabular-nums text-primary">
                              {t("cloy.pointsCost", { points: reward.pointsCost })}
                            </Badge>
                            <Badge variant="secondary" className="font-medium">
                              {t(`loy.type.${reward.type.toLowerCase()}`)}
                              {reward.type === "PERCENT_DISCOUNT"
                                ? ` · ${reward.value}%`
                                : reward.type === "AMOUNT_OFF"
                                  ? ` · ${formatMoney(reward.value, currency, lang)}`
                                  : reward.menuItemName
                                    ? ` · ${pick(
                                        { name: reward.menuItemName, nameAr: reward.menuItemNameAr, nameFr: reward.menuItemNameFr },
                                        "name"
                                      )}`
                                    : ""}
                            </Badge>
                          </div>
                          <p className="line-clamp-2 text-sm text-muted-foreground">
                            {pick(reward, "description") || "—"}
                          </p>
                          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {reward.minSubtotal > 0 ? (
                              <span>
                                {t("loy.minSubtotal", {
                                  amount: formatMoney(reward.minSubtotal, currency, lang),
                                })}
                              </span>
                            ) : null}
                            {reward.type === "PERCENT_DISCOUNT" &&
                            reward.maxDiscountAmount != null ? (
                              <span>
                                {t("loy.maxDiscount", {
                                  amount: formatMoney(reward.maxDiscountAmount, currency, lang),
                                })}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      {canManage ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Switch
                            checked={reward.isActive}
                            onCheckedChange={(checked) => void toggleReward(reward, checked)}
                            aria-label={t("loy.toggleActive")}
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openEdit(reward)}
                            aria-label={t("loy.editReward", { name: pick(reward, "name") })}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleting(reward)}
                            aria-label={t("loy.deleteReward", { name: pick(reward, "name") })}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      ) : (
                        <Badge variant="outline" className="shrink-0">
                          {reward.isActive ? t("common.active") : t("loy.inactive")}
                        </Badge>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          {/* ── Members ──────────────────────────────────────────────── */}
          <TabsContent value="members" className="space-y-4">
            <div className="relative max-w-sm">
              <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={memberQuery}
                onChange={(e) => setMemberQuery(e.target.value)}
                placeholder={t("loy.searchMembers")}
                className="ps-9"
                aria-label={t("loy.searchMembers")}
              />
            </div>

            {filteredMembers.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center gap-2 py-14 text-center">
                  <Users className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">{t("loy.noMembers")}</p>
                </CardContent>
              </Card>
            ) : (
              <div className="custom-scrollbar max-h-[68vh] space-y-2.5 overflow-y-auto pb-1">
                {filteredMembers.map((member) => (
                  <Card key={member.id} className="border-border/80 shadow-sm">
                    <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                          {member.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate font-semibold">{member.name}</p>
                            <Badge
                              variant="outline"
                              className={cn(
                                "font-semibold",
                                member.tier === "BRONZE" && "border-amber-700/30 bg-amber-700/10 text-amber-800 dark:text-amber-300",
                                member.tier === "SILVER" && "border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300",
                                member.tier === "GOLD" && "border-yellow-500/40 bg-yellow-500/15 text-yellow-700 dark:text-yellow-400",
                                member.tier === "PLATINUM" && "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                              )}
                            >
                              <Star className="h-3 w-3" aria-hidden="true" />
                              {t(`cloy.tier.${member.tier.toLowerCase()}`)}
                            </Badge>
                          </div>
                          <p
                            className="flex items-center gap-1.5 truncate text-xs text-muted-foreground"
                            dir="ltr"
                          >
                            {member.phone ? (
                              <>
                                <Phone className="h-3 w-3 shrink-0" aria-hidden="true" />
                                {member.phone}
                              </>
                            ) : (
                              member.email
                            )}{" · "}
                            {t("loy.joined", { date: formatDate(member.joinedAt, lang) })}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                        <div className="text-center">
                          <p className="text-lg font-bold tabular-nums leading-none text-primary">
                            {member.points}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{t("loy.points")}</p>
                        </div>
                        <div className="text-center">
                          <p className="text-lg font-bold tabular-nums leading-none">
                            {member.lifetimePoints}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{t("loy.lifetime")}</p>
                        </div>
                        <div className="text-center">
                          <p className="text-lg font-bold tabular-nums leading-none">
                            {member.visitCount}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{t("loy.visits")}</p>
                        </div>
                        {canManage ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-1.5"
                            onClick={() => {
                              setAdjusting(member);
                              setAdjustDelta("");
                              setAdjustNote("");
                            }}
                          >
                            <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                            {t("loy.adjust")}
                          </Button>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          {/* ── History ───────────────────────────────────────────────── */}
          <TabsContent value="history" className="space-y-3">
            {data.transactions.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center gap-2 py-14 text-center">
                  <History className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
                  <p className="text-sm text-muted-foreground">{t("loy.noHistory")}</p>
                </CardContent>
              </Card>
            ) : (
              <div className="custom-scrollbar max-h-[68vh] space-y-2 overflow-y-auto pb-1">
                {data.transactions.map((tx) => (
                  <TransactionRow key={tx.id} tx={tx} currency={currency} />
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}

      {/* ── Reward editor dialog ────────────────────────────────────── */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing ? t("loy.editRewardTitle") : t("loy.newRewardTitle")}
            </DialogTitle>
            <DialogDescription>{t("loy.rewardHint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="rw-name">{t("loy.fName")} *</Label>
              <Input
                id="rw-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                maxLength={60}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rw-name-ar">{t("loy.fNameAr")}</Label>
                <Input
                  id="rw-name-ar"
                  dir="rtl"
                  value={form.nameAr}
                  onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
                  maxLength={60}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rw-name-fr">{t("loy.fNameFr")}</Label>
                <Input
                  id="rw-name-fr"
                  dir="ltr"
                  value={form.nameFr}
                  onChange={(e) => setForm({ ...form, nameFr: e.target.value })}
                  maxLength={60}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rw-desc">{t("loy.fDesc")}</Label>
              <Textarea
                id="rw-desc"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
                maxLength={200}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rw-type">{t("loy.fType")}</Label>
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm({ ...form, type: v as RewardTypeKey })}
                >
                  <SelectTrigger id="rw-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PERCENT_DISCOUNT">{t("loy.type.percent_discount")}</SelectItem>
                    <SelectItem value="AMOUNT_OFF">{t("loy.type.amount_off")}</SelectItem>
                    <SelectItem value="FREE_ITEM">{t("loy.type.free_item")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {form.type !== "FREE_ITEM" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="rw-value">
                    {form.type === "PERCENT_DISCOUNT" ? t("loy.fValuePercent") : t("loy.fValueAmount")}
                  </Label>
                  <Input
                    id="rw-value"
                    type="number"
                    min={form.type === "PERCENT_DISCOUNT" ? 1 : 0.01}
                    max={form.type === "PERCENT_DISCOUNT" ? 90 : undefined}
                    step={form.type === "PERCENT_DISCOUNT" ? 1 : 0.5}
                    value={form.value}
                    onChange={(e) => setForm({ ...form, value: e.target.value })}
                  />
                </div>
              ) : null}
            </div>

            {form.type === "PERCENT_DISCOUNT" ? (
              <div className="space-y-1.5">
                <Label htmlFor="rw-cap">{t("loy.fCap")}</Label>
                <Input
                  id="rw-cap"
                  type="number"
                  min={0.01}
                  step={0.5}
                  placeholder={t("loy.fCapPlaceholder")}
                  value={form.maxDiscountAmount}
                  onChange={(e) => setForm({ ...form, maxDiscountAmount: e.target.value })}
                />
                <p className="text-xs text-muted-foreground">{t("loy.fCapHint")}</p>
              </div>
            ) : null}

            {form.type === "FREE_ITEM" ? (
              <div className="space-y-1.5">
                <Label htmlFor="rw-item">{t("loy.fTargetItem")} *</Label>
                <Select
                  value={form.menuItemId || "none"}
                  onValueChange={(v) => setForm({ ...form, menuItemId: v === "none" ? "" : v })}
                >
                  <SelectTrigger id="rw-item">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("loy.fNoTarget")}</SelectItem>
                    {menuItems.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {pick(item, "name")} · {formatMoney(item.price, currency, lang)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rw-cost">{t("loy.fPointsCost")} *</Label>
                <Input
                  id="rw-cost"
                  type="number"
                  min={1}
                  step={1}
                  value={form.pointsCost}
                  onChange={(e) => setForm({ ...form, pointsCost: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rw-min">{t("loy.fMinSubtotal")}</Label>
                <Input
                  id="rw-min"
                  type="number"
                  min={0}
                  step={0.5}
                  value={form.minSubtotal}
                  onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border bg-muted/30 px-3.5 py-2.5">
              <Label htmlFor="rw-active" className="cursor-pointer text-sm font-medium">
                {t("loy.fActive")}
              </Label>
              <Switch
                id="rw-active"
                checked={form.isActive}
                onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => void saveReward()}
              disabled={
                saving ||
                form.name.trim().length < 2 ||
                Number(form.pointsCost) < 1 ||
                (form.type === "FREE_ITEM" && !form.menuItemId) ||
                (form.type !== "FREE_ITEM" && !(Number(form.value) > 0))
              }
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              {editing ? t("common.save") : t("loy.createReward")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Reward delete confirm ───────────────────────────────────── */}
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("loy.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("loy.deleteDesc", { name: deleting ? pick(deleting, "name") : "" })}
            </AlertDialogDescription>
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

      {/* ── Member point adjustment dialog ─────────────────────────── */}
      <Dialog open={Boolean(adjusting)} onOpenChange={(open) => !open && setAdjusting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t("loy.adjustTitle", { name: adjusting?.name ?? "" })}
            </DialogTitle>
            <DialogDescription>{t("loy.adjustDesc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-xl border bg-muted/30 px-3.5 py-2.5 text-sm">
              <span className="text-muted-foreground">{t("loy.currentBalance")}</span>
              <span className="font-bold tabular-nums text-primary">
                {adjusting?.points ?? 0} {t("loy.points")}
              </span>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="adj-delta">{t("loy.fDelta")} *</Label>
              <Input
                id="adj-delta"
                type="number"
                step={1}
                placeholder={t("loy.fDeltaPlaceholder")}
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("loy.fDeltaHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="adj-note">{t("loy.fAdjustNote")}</Label>
              <Input
                id="adj-note"
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                maxLength={200}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjusting(null)}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void saveAdjustment()} disabled={adjustingBusy}>
              {adjustingBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : null}
              {t("loy.applyAdjust")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/* ------------------------------ ledger row ------------------------------ */

function TransactionRow({ tx, currency }: { tx: LoyaltyTransactionDTO; currency: string }) {
  const { t, lang } = useI18n();
  const positive = tx.points >= 0;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 shadow-sm">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full",
            tx.kind === "ACCRUAL"
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : tx.kind === "REDEMPTION"
                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                : "bg-primary/10 text-primary"
          )}
        >
          {tx.kind === "ACCRUAL" ? (
            <TrendingUp className="h-4 w-4" aria-hidden="true" />
          ) : tx.kind === "REDEMPTION" ? (
            <Coins className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Gauge className="h-4 w-4" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold">
              {tx.memberName ?? "—"}
              {tx.rewardName ? (
                <span className="text-muted-foreground"> · {tx.rewardName}</span>
              ) : null}
            </p>
            <Badge variant="secondary" className="text-[11px] font-medium">
              {t(`loy.kind.${tx.kind.toLowerCase()}`)}
            </Badge>
            {tx.clamped ? (
              <Badge variant="outline" className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                {t("loy.clamped")}
              </Badge>
            ) : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {tx.note ?? (tx.orderNumber != null ? t("loy.orderN", { number: tx.orderNumber }) : "—")}
            {" · "}
            {formatDate(tx.createdAt, lang)}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {tx.discountAmount > 0 ? (
          <div className="text-end">
            <p className="text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              −{formatMoney(tx.discountAmount, currency, lang)}
            </p>
            <p className="text-[11px] text-muted-foreground">{t("loy.discountGiven")}</p>
          </div>
        ) : null}
        <p
          className={cn(
            "text-lg font-bold tabular-nums",
            positive
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-amber-600 dark:text-amber-400"
          )}
          dir="ltr"
        >
          {positive ? "+" : ""}
          {tx.points}
        </p>
      </div>
    </div>
  );
}
