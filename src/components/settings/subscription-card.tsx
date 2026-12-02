"use client";

// Subscription card (Settings → Subscription, OWNER-only). The dashboard's
// detailed subscription surface:
//
//   • live status chip — trial countdown, active subscription window or the
//     trial-expired warning
//   • the value note (1,000 MAD application value / 149 MAD subscription)
//   • "Submit payment confirmation" → the Cash Plus modal (owner mode)
//   • the workspace's payment history with review states
//
// The Countdown reuses the shared subscription API. Staff roles don't render
// this card (owner settings section).

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Hourglass, ShieldCheck, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useI18n } from "@/lib/i18n";
import { formatDate, formatMoney } from "@/lib/format";
import { CashPlusModal } from "@/components/shared/cash-plus-modal";
import {
  APPLICATION_VALUE_MAD,
  SUBSCRIPTION_MAD,
  type SubscriptionPaymentDTO,
  type SubscriptionState,
} from "@/lib/subscription";

interface SubscriptionPayload {
  state: SubscriptionState["state"];
  trialEndsAt: string | null;
  subscriptionUntil: string | null;
  pricing: { applicationValueMad: number; subscriptionMad: number; subscriptionDays: number };
  payments: SubscriptionPaymentDTO[];
}

export function SubscriptionCard() {
  const { t, lang } = useI18n();
  const [payload, setPayload] = useState<SubscriptionPayload | null>(null);
  const [payOpen, setPayOpen] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/tenant/subscription");
      if (!res.ok) return;
      setPayload((await res.json()) as SubscriptionPayload);
    } catch {
      // keep whatever we had
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch("/api/tenant/subscription");
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as SubscriptionPayload;
      if (!cancelled) setPayload(data);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!payload) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4.5 text-primary" aria-hidden="true" />
          {t("sub.status.title")}
        </CardTitle>
        <Button size="sm" className="gap-2" onClick={() => setPayOpen(true)}>
          <Wallet className="size-4" aria-hidden="true" />
          {t("sub.submit")}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Live status line */}
        <div className="flex flex-wrap items-center gap-2">
          {payload.state === "TRIAL" ? (
            <Badge className="gap-1.5 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400" variant="outline">
              <Hourglass className="size-3.5" aria-hidden="true" />
              {t("sub.status.trial")}
              {payload.trialEndsAt
                ? ` — ${formatDate(payload.trialEndsAt, lang)}`
                : null}
            </Badge>
          ) : payload.state === "SUBSCRIBED" ? (
            <Badge className="gap-1.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" variant="outline">
              <CalendarClock className="size-3.5" aria-hidden="true" />
              {payload.subscriptionUntil
                ? t("sub.status.subscribedUntil", {
                    date: formatDate(payload.subscriptionUntil, lang),
                  })
                : t("sub.status.subscribed")}
            </Badge>
          ) : payload.state === "TRIAL_EXPIRED" ? (
            <Badge className="gap-1.5 border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400" variant="outline">
              {t("sub.status.expired")}
            </Badge>
          ) : (
            <Badge variant="outline">{t("sub.status.active")}</Badge>
          )}
        </div>

        <p className="text-sm leading-relaxed text-muted-foreground">
          {t("sub.valueNote", {
            value: APPLICATION_VALUE_MAD.toLocaleString("en-US"),
            price: SUBSCRIPTION_MAD,
          })}
        </p>

        {/* Payment history */}
        <div>
          <p className="text-sm font-semibold">{t("sub.history")}</p>
          {payload.payments.length === 0 ? (
            <p className="mt-2 rounded-lg border border-dashed px-3 py-3 text-center text-xs text-muted-foreground">
              {t("sub.noPayments")}
            </p>
          ) : (
            <div className="mt-2 overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("cplus.fReference")}</TableHead>
                    <TableHead>{t("cplus.amount")}</TableHead>
                    <TableHead>{t("common.status")}</TableHead>
                    <TableHead>{t("sub.colDate")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payload.payments.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-mono text-xs" dir="ltr">
                        {p.reference}
                      </TableCell>
                      <TableCell className="tabular-nums" dir="ltr">
                        {formatMoney(p.amount, p.currency, lang)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={
                            p.status === "APPROVED"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                              : p.status === "PENDING"
                                ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                : "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-400"
                          }
                        >
                          {t(`sub.status.${p.status.toLowerCase()}`)}
                        </Badge>
                        {p.status === "REJECTED" && p.reviewNote ? (
                          <p className="mt-1 max-w-48 text-[11px] leading-snug text-muted-foreground">
                            {p.reviewNote}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(p.createdAt, lang)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </CardContent>

      <CashPlusModal open={payOpen} onOpenChange={setPayOpen} mode="owner" onSubmitted={refresh} />
    </Card>
  );
}
