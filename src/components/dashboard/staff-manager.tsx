"use client";

// Owner-only team management. Every action here calls an API that is locked
// to the OWNER role server-side (staff:manage permission) — even if this UI
// were tampered with, managers and staff would receive 403 Forbidden.

import { useCallback, useEffect, useState } from "react";
import { Check, Coins, Copy, KeyRound, Plus, Power, Trash2, UserRoundX, Users } from "lucide-react";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { UserRoleBadge } from "@/components/shared/status-badges";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney, initials } from "@/lib/format";
import type { StaffRow, TenantSettingsDTO, TipSummaryRow, UserRole } from "@/lib/types";

const ASSIGNABLE_ROLES: UserRole[] = ["MANAGER", "STAFF"];

/** #55 — fetches the per-waiter tips summary + the tenant currency. */
async function fetchTipsOversight(): Promise<{
  byUser: Record<string, TipSummaryRow>;
  currency: string;
} | null> {
  const [tipsRes, settingsRes] = await Promise.all([
    apiGet<{ tips: TipSummaryRow[] }>("/api/tenant/tips"),
    apiGet<{ settings: TenantSettingsDTO }>("/api/tenant/settings"),
  ]);
  if (!tipsRes.ok || !tipsRes.data) return null;
  return {
    byUser: Object.fromEntries(tipsRes.data.tips.map((row) => [row.userId, row])),
    currency: settingsRes.ok && settingsRes.data ? settingsRes.data.settings.currency : "USD",
  };
}

export function StaffManager() {
  const me = useAuthStore((s) => s.user);
  const { t, lang } = useI18n();
  const { data, error, loading, refreshing, refresh, setData } = useApiData<{ staff: StaffRow[] }>(
    "/api/tenant/staff",
    t("team.loadError")
  );
  const staff = data?.staff ?? [];

  const [addOpen, setAddOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", role: "STAFF", password: "" });

  const [busyId, setBusyId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StaffRow | null>(null);
  const [resetting, setResetting] = useState<StaffRow | null>(null);
  const [tempCredential, setTempCredential] = useState<{ name: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const setStaff = (updater: (prev: StaffRow[]) => StaffRow[]) => {
    setData((prev) => (prev ? { staff: updater(prev.staff) } : prev));
  };

  const applyMember = (member: StaffRow) => {
    setStaff((prev) =>
      prev
        .map((m) => (m.id === member.id ? member : m))
        .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name))
    );
  };

  const roleLabel = (role: UserRole) =>
    role === "MANAGER"
      ? t("status.role.manager")
      : role === "STAFF"
        ? t("team.roleStaffOption")
        : t("status.role.owner");

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    const res = await apiPost<{ member: StaffRow; tempPassword?: string }>("/api/tenant/staff", {
      name: form.name,
      email: form.email,
      role: form.role,
      password: form.password || undefined,
    });
    setSubmitting(false);
    if (res.ok && res.data) {
      applyMember(res.data.member);
      setAddOpen(false);
      setForm({ name: "", email: "", role: "STAFF", password: "" });
      if (res.data.tempPassword) {
        setTempCredential({ name: res.data.member.name, password: res.data.tempPassword });
      } else {
        toast.success(t("team.joinedToast", { name: res.data.member.name }));
      }
    } else {
      toast.error(res.error ?? t("team.addFailed"));
    }
  }

  async function handleRoleChange(member: StaffRow, role: UserRole) {
    if (member.role === role) return;
    setBusyId(member.id);
    const res = await apiPatch<{ member: StaffRow }>(`/api/tenant/staff/${member.id}`, {
      action: "set-role",
      role,
    });
    setBusyId(null);
    if (res.ok && res.data) {
      applyMember(res.data.member);
      toast.success(t("team.roleChanged", { name: member.name, role: roleLabel(role) }));
    } else {
      toast.error(res.error ?? t("team.roleChangeFailed"));
    }
  }

  async function handleToggleActive(member: StaffRow) {
    const action = member.isActive ? "deactivate" : "activate";
    setBusyId(member.id);
    // Optimistic flip for snappy UX; revert on failure.
    setStaff((prev) => prev.map((m) => (m.id === member.id ? { ...m, isActive: !m.isActive } : m)));
    const res = await apiPatch<{ member: StaffRow }>(`/api/tenant/staff/${member.id}`, { action });
    setBusyId(null);
    if (res.ok && res.data) {
      applyMember(res.data.member);
      toast.success(
        action === "deactivate"
          ? t("team.deactivatedToast", { name: member.name })
          : t("team.reactivatedToast", { name: member.name })
      );
    } else {
      setStaff((prev) => prev.map((m) => (m.id === member.id ? { ...m, isActive: member.isActive } : m)));
      toast.error(res.error ?? t("team.updateFailed"));
    }
  }

  async function handleResetPassword() {
    if (!resetting) return;
    const member = resetting;
    setResetting(null);
    setBusyId(member.id);
    const res = await apiPatch<{ tempPassword: string }>(`/api/tenant/staff/${member.id}`, {
      action: "reset-password",
    });
    setBusyId(null);
    if (res.ok && res.data) {
      setTempCredential({ name: member.name, password: res.data.tempPassword });
    } else {
      toast.error(res.error ?? t("team.resetFailed"));
    }
  }

  async function handleRemove() {
    if (!removing) return;
    const member = removing;
    setRemoving(null);
    setBusyId(member.id);
    const res = await apiDelete(`/api/tenant/staff/${member.id}`);
    setBusyId(null);
    if (res.ok) {
      setStaff((prev) => prev.filter((m) => m.id !== member.id));
      toast.success(t("team.removedToast", { name: member.name }));
    } else {
      toast.error(res.error ?? t("team.removeFailed"));
    }
  }

  async function copyPassword() {
    if (!tempCredential) return;
    try {
      await navigator.clipboard.writeText(tempCredential.password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t("team.copyFailed"));
    }
  }

  const isManageable = (m: StaffRow) => (m.role === "MANAGER" || m.role === "STAFF") && m.id !== me?.id;

  /* #55 — per-waiter tip totals (today) for the oversight table. */
  const [tipsByUser, setTipsByUser] = useState<Record<string, TipSummaryRow>>({});
  const [currency, setCurrency] = useState("USD");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const data = await fetchTipsOversight();
      if (!cancelled && data) {
        setTipsByUser(data.byUser);
        setCurrency(data.currency);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshAll = useCallback(() => {
    refresh();
    // #55 — the tips oversight refreshes with the team list.
    void (async () => {
      const data = await fetchTipsOversight();
      if (data) {
        setTipsByUser(data.byUser);
        setCurrency(data.currency);
      }
    })();
  }, [refresh]);

  return (
    <section aria-labelledby="team-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="team-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <Users className="h-6 w-6 text-primary" aria-hidden="true" /> {t("team.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("team.sub")}</p>
        </div>
        <div className="flex gap-2">
          <RefreshButton onClick={refreshAll} loading={refreshing} />
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="h-4 w-4" /> {t("team.addMember")}
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>{t("team.newMemberTitle")}</DialogTitle>
                <DialogDescription>{t("team.newMemberDesc")}</DialogDescription>
              </DialogHeader>
              <form onSubmit={handleAdd} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="member-name">{t("common.name")}</Label>
                  <Input
                    id="member-name"
                    placeholder={t("team.namePlaceholder")}
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="member-email">{t("common.email")}</Label>
                  <Input
                    id="member-email"
                    type="email"
                    placeholder={t("team.emailPlaceholder")}
                    value={form.email}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                    required
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="member-role">{t("common.role")}</Label>
                    <Select value={form.role} onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}>
                      <SelectTrigger id="member-role" aria-label={t("common.role")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ASSIGNABLE_ROLES.map((r) => (
                          <SelectItem key={r} value={r}>
                            {roleLabel(r)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="member-password">{t("team.passwordOptional")}</Label>
                    <Input
                      id="member-password"
                      type="text"
                      placeholder={t("team.passwordAuto")}
                      value={form.password}
                      onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">{t("team.passwordHint")}</p>
                <DialogFooter>
                  <Button type="submit" disabled={submitting} className="gap-2">
                    {submitting ? t("team.adding") : t("team.addToTeam")}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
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
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : staff.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Users className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("team.empty")}</p>
            </div>
          ) : (
            <div className="custom-scrollbar max-h-[65vh] overflow-auto">
              <table className="w-full min-w-140 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-6 py-3.5 font-medium">{t("team.colMember")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("common.role")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("common.status")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("team.tipsToday")}</th>
                    <th className="px-4 py-3.5 font-medium">{t("team.colJoined")}</th>
                    <th className="px-6 py-3.5 text-end font-medium">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {staff.map((member) => (
                    <tr key={member.id} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-3">
                          <Avatar className="h-9 w-9 border">
                            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
                              {initials(member.name)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 font-medium">
                              <span className="truncate">{member.name}</span>
                              {member.id === me?.id ? (
                                <Badge variant="secondary" className="shrink-0">
                                  {t("common.you")}
                                </Badge>
                              ) : null}
                            </p>
                            <p className="truncate text-xs text-muted-foreground" dir="ltr">
                              {member.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {isManageable(member) ? (
                          <Select
                            value={member.role}
                            onValueChange={(v) => handleRoleChange(member, v as UserRole)}
                            disabled={busyId === member.id}
                          >
                            <SelectTrigger className="h-9 w-40" aria-label={t("team.changeRoleAria", { name: member.name })}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {ASSIGNABLE_ROLES.map((r) => (
                                <SelectItem key={r} value={r}>
                                  {roleLabel(r)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <UserRoleBadge role={member.role} />
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        {member.isActive ? (
                          <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400">
                            {t("common.active")}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-red-500/30 bg-red-500/10 font-medium text-red-700 dark:text-red-400">
                            {t("common.deactivated")}
                          </Badge>
                        )}
                      </td>
                      {/* #55 — tips recorded today (waiter oversight). */}
                      <td className="px-4 py-3.5">
                        {tipsByUser[member.id] && tipsByUser[member.id].today > 0 ? (
                          <Badge
                            variant="outline"
                            className="gap-1 border-amber-500/30 bg-amber-500/10 font-medium text-amber-700 dark:text-amber-400"
                            title={t("team.tipsWeek") + ": " + formatMoney(tipsByUser[member.id].week, currency, lang)}
                          >
                            <Coins className="h-3 w-3" aria-hidden="true" />
                            {formatMoney(tipsByUser[member.id].today, currency, lang)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground/50">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-muted-foreground">{formatDate(member.createdAt, lang)}</td>
                      <td className="px-6 py-3.5">
                        {isManageable(member) ? (
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleToggleActive(member)}
                              disabled={busyId === member.id}
                              aria-label={member.isActive ? t("team.deactivateAria", { name: member.name }) : t("team.reactivateAria", { name: member.name })}
                              title={member.isActive ? t("team.deactivateTitle") : t("team.reactivateTitle")}
                              className="text-muted-foreground hover:text-primary"
                            >
                              <Power className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setResetting(member)}
                              disabled={busyId === member.id}
                              aria-label={t("team.resetAria", { name: member.name })}
                              title={t("team.resetTitle")}
                              className="text-muted-foreground hover:text-primary"
                            >
                              <KeyRound className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setRemoving(member)}
                              disabled={busyId === member.id}
                              aria-label={t("team.removeAria", { name: member.name })}
                              title={t("team.removeTitle")}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        ) : (
                          <div className="flex justify-end">
                            <UserRoundX className="h-4 w-4 text-muted-foreground/40" aria-hidden="true" />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* One-time temporary credential reveal */}
      <Dialog open={Boolean(tempCredential)} onOpenChange={(open) => !open && setTempCredential(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("team.tempPasswordTitle", { name: tempCredential?.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("team.tempPasswordDesc")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/50 px-4 py-3">
            <code className="font-mono text-base font-semibold tracking-wide" dir="ltr">
              {tempCredential?.password}
            </code>
            <Button variant="outline" size="sm" onClick={copyPassword} className="gap-2">
              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
              {copied ? t("common.copied") : t("common.copy")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("team.tempPasswordNote")}</p>
        </DialogContent>
      </Dialog>

      {/* Reset password confirmation */}
      <AlertDialog open={Boolean(resetting)} onOpenChange={(open) => !open && setResetting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("team.resetConfirmTitle", { name: resetting?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("team.resetConfirmDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleResetPassword}>{t("team.resetConfirmAction")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Remove confirmation */}
      <AlertDialog open={Boolean(removing)} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("team.removeConfirmTitle", { name: removing?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("team.removeConfirmDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleRemove}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("team.removeConfirmAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
