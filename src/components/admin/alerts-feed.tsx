"use client";

// #54 — Super Admin immediate-alert feed.
//
// The instant a new workspace registers (or a Cash Plus payment confirmation
// is submitted), two dispatches land here — one per channel:
//   EMAIL → touilebabdelmounim74@gmail.com   SMS → +212621862014
// The feed re-syncs every 10s (near-real-time) and the sidebar bell badge
// toasts the moment a new dispatch arrives while the portal is open.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Building2,
  CheckCheck,
  CircleDot,
  HandCoins,
  Inbox,
  Mail,
  MessageSquareText,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiGet } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { ADMIN_SMS_PHONE } from "@/lib/admin-phone";
import { SUPPORT_EMAIL } from "@/lib/subscription";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  AdminAlertChannel,
  AdminAlertDTO,
  AdminAlertKind,
  AdminAlertsResponse,
} from "@/lib/types";

const LIVE_POLL_MS = 10_000;

type KindFilter = "ALL" | AdminAlertKind;
type ChannelFilter = "ALL" | AdminAlertChannel;

const KIND_META: Record<AdminAlertKind, { key: string; icon: typeof UserPlus; classes: string }> = {
  REGISTRATION: {
    key: "admin.alerts.kind.registration",
    icon: UserPlus,
    classes: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  },
  PAYMENT_SUBMISSION: {
    key: "admin.alerts.kind.payment",
    icon: HandCoins,
    classes: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  },
};

const CHANNEL_META: Record<AdminAlertChannel, { key: string; icon: typeof Mail; classes: string }> = {
  EMAIL: {
    key: "admin.alerts.channel.email",
    icon: Mail,
    classes: "bg-primary/10 text-primary border-primary/30",
  },
  SMS: {
    key: "admin.alerts.channel.sms",
    icon: MessageSquareText,
    classes: "bg-teal-500/10 text-teal-700 dark:text-teal-400 border-teal-500/30",
  },
};

/* --------------------------- live polling layer --------------------------- */

/** Fetches the feed now and re-syncs on a 10s interval while mounted. */
function useAlertsPolling(query: string, enabled = true) {
  const { data, error, loading, refreshing, refresh, setData } =
    useApiData<AdminAlertsResponse>(`/api/admin/alerts${query}`, undefined);

  useEffect(() => {
    if (!enabled) return;
    const interval = window.setInterval(() => void refresh(), LIVE_POLL_MS);
    return () => window.clearInterval(interval);
  }, [enabled, refresh]);

  return { data, error, loading, refreshing, refresh, setData };
}

/**
 * Sidebar bell: watches the feed on a 10s interval, toasts the instant a new
 * dispatch arrives and shows the 24h recent count. Returns null while quiet.
 */
export function AlertsNavBadge({ onNew }: { onNew?: () => void }) {
  const { t } = useI18n();
  const { data } = useAlertsPolling("?limit=5");
  const lastNewestId = useRef<string | null>(null);

  const newest = data?.alerts[0] ?? null;
  const recentCount = data?.recentCount ?? 0;

  useEffect(() => {
    if (!newest) return;
    if (lastNewestId.current === null) {
      // first poll after mount — baseline, no toast
      lastNewestId.current = newest.id;
      return;
    }
    if (newest.id !== lastNewestId.current) {
      lastNewestId.current = newest.id;
      const isRegistration = newest.kind === "REGISTRATION";
      toast.success(
        isRegistration
          ? t("admin.alerts.newRegistrationToast", { name: newest.tenantName ?? "" })
          : t("admin.alerts.newPaymentToast", { name: newest.tenantName ?? "" }),
        { description: t("admin.alerts.newAlertDesc", { channel: t(CHANNEL_META[newest.channel].key) }) }
      );
      onNew?.();
    }
  }, [newest, t, onNew]);

  if (recentCount === 0) return null;
  return (
    <span
      className="ms-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-none text-primary-foreground"
      aria-label={t("admin.alerts.badgeAria", { count: recentCount })}
    >
      {recentCount}
    </span>
  );
}

/* ------------------------------- the feed view ------------------------------ */

export function AlertsFeed({ onOpenTenants }: { onOpenTenants: () => void }) {
  const { t, lang } = useI18n();
  const [kindFilter, setKindFilter] = useState<KindFilter>("ALL");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("ALL");

  const query = `?limit=100${kindFilter !== "ALL" ? `&kind=${kindFilter}` : ""}${
    channelFilter !== "ALL" ? `&channel=${channelFilter}` : ""
  }`;
  const { data, error, loading, refreshing, refresh } = useAlertsPolling(query);

  const alerts = data?.alerts ?? [];

  const kindChip = useCallback(
    (id: KindFilter, label: string) => (
      <button
        key={id}
        type="button"
        onClick={() => setKindFilter(id)}
        aria-pressed={kindFilter === id}
        className={cn(
          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
          kindFilter === id
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-background text-muted-foreground hover:bg-accent"
        )}
      >
        {label}
      </button>
    ),
    [kindFilter]
  );

  const channelChip = useCallback(
    (id: ChannelFilter, label: string) => (
      <button
        key={id}
        type="button"
        onClick={() => setChannelFilter(id)}
        aria-pressed={channelFilter === id}
        className={cn(
          "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
          channelFilter === id
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border bg-background text-muted-foreground hover:bg-accent"
        )}
      >
        {label}
      </button>
    ),
    [channelFilter]
  );

  return (
    <section aria-labelledby="alerts-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="alerts-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">
            {t("admin.alerts.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("admin.alerts.sub")}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            {t("admin.alerts.live")}
          </span>
          <RefreshButton onClick={refresh} loading={refreshing} />
        </div>
      </div>

      {/* Destination strip — the two Super Admin channels, always visible. */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary">
          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          <span dir="ltr">{SUPPORT_EMAIL}</span>
        </span>
        <span className="flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/5 px-3 py-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
          <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
          <span dir="ltr">{ADMIN_SMS_PHONE}</span>
        </span>
      </div>

      {/* Kind + channel filters */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("admin.alerts.filterKind")}
          </span>
          {kindChip("ALL", t("admin.alerts.filterAll"))}
          {kindChip("REGISTRATION", t("admin.alerts.kind.registration"))}
          {kindChip("PAYMENT_SUBMISSION", t("admin.alerts.kind.payment"))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="me-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("admin.alerts.filterChannel")}
          </span>
          {channelChip("ALL", t("admin.alerts.filterAll"))}
          {channelChip("EMAIL", t("admin.alerts.channel.email"))}
          {channelChip("SMS", t("admin.alerts.channel.sms"))}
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

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : alerts.length === 0 ? (
        <Card className="border-border/80 shadow-sm">
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <Inbox className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{t("admin.alerts.empty")}</p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {alerts.map((alert) => (
            <AlertCard key={alert.id} alert={alert} onOpenTenants={onOpenTenants} lang={lang} />
          ))}
        </ul>
      )}
    </section>
  );
}

function AlertCard({
  alert,
  onOpenTenants,
  lang,
}: {
  alert: AdminAlertDTO;
  onOpenTenants: () => void;
  lang: string;
}) {
  const { t } = useI18n();
  const kind = KIND_META[alert.kind];
  const channel = CHANNEL_META[alert.channel];

  return (
    <li>
      <Card className="border-border/80 shadow-sm transition-colors hover:border-primary/30">
        <CardContent className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={cn("gap-1.5 font-medium", kind.classes)}>
              <kind.icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(kind.key)}
            </Badge>
            <Badge variant="outline" className={cn("gap-1.5 font-medium", channel.classes)}>
              <channel.icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t(channel.key)} · <span dir="ltr">{alert.recipient}</span>
            </Badge>
            <span className="text-xs text-muted-foreground">{formatRelative(alert.createdAt, lang)}</span>
            <span className="ms-auto">
              {alert.status === "SENT" ? (
                <Badge variant="outline" className="gap-1.5 border-emerald-500/30 bg-emerald-500/10 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("admin.alerts.status.sent")}
                </Badge>
              ) : alert.status === "FAILED" ? (
                <Badge variant="outline" className="border-red-500/30 bg-red-500/10 font-medium text-red-700 dark:text-red-400">
                  {t("admin.alerts.status.failed")}
                </Badge>
              ) : (
                <Badge variant="outline" className="gap-1.5 font-medium text-muted-foreground">
                  <CircleDot className="h-3 w-3" aria-hidden="true" />
                  {t("admin.alerts.status.logged")}
                </Badge>
              )}
            </span>
          </div>

          <p className="mt-3 text-sm font-semibold" dir="auto">
            {alert.subject}
          </p>
          {alert.tenantName ? (
            <button
              type="button"
              onClick={onOpenTenants}
              className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            >
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              {alert.tenantName}
            </button>
          ) : null}
          <pre
            dir="ltr"
            className="custom-scrollbar mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed text-foreground/90"
          >
            {alert.body}
          </pre>
        </CardContent>
      </Card>
    </li>
  );
}
