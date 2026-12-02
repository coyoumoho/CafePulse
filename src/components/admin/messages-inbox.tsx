"use client";

// Super Admin — the platform support inbox. Every "Contact Us" submission is
// routed here (and the direct mailto on the public page targets the same
// address), so no inquiry can be lost.

import { Mail, MailOpen, MessageSquareText } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshButton } from "@/components/shared/refresh-button";
import { useApiData } from "@/lib/use-api-data";
import { useI18n } from "@/lib/i18n";
import { formatRelative } from "@/lib/format";
import { SUPPORT_EMAIL } from "@/lib/subscription";

interface InboxMessage {
  id: string;
  name: string;
  email: string;
  topic: string;
  message: string;
  status: string;
  createdAt: string;
}

interface InboxPayload {
  supportEmail: string;
  messages: InboxMessage[];
}

const TOPIC_KEYS: Record<string, string> = {
  TECHNICAL: "contact.topic.TECHNICAL",
  BILLING: "contact.topic.BILLING",
  SETUP: "contact.topic.SETUP",
  GENERAL: "contact.topic.GENERAL",
};

export function MessagesInbox() {
  const { t, lang } = useI18n();
  const { data, error, loading, refreshing, refresh } = useApiData<InboxPayload>(
    "/api/admin/messages",
    t("admin.messages.loadError")
  );
  const messages = data?.messages ?? [];

  return (
    <section aria-labelledby="messages-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="messages-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <MessageSquareText className="h-6 w-6 text-primary" aria-hidden="true" /> {t("admin.messages.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("admin.messages.sub")}</p>
        </div>
        <RefreshButton onClick={refresh} loading={refreshing} />
      </div>

      {/* The routing address every inquiry targets. */}
      <Alert>
        <Mail className="size-4 shrink-0" aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-semibold">{t("admin.messages.routedTo")}</span>
          <span dir="ltr">{SUPPORT_EMAIL}</span>
        </AlertDescription>
      </Alert>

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
        <CardContent className="p-4 sm:p-6">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <MailOpen className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("admin.messages.empty")}</p>
            </div>
          ) : (
            <ul className="custom-scrollbar max-h-[70vh] space-y-2.5 overflow-y-auto pe-2">
              {messages.map((m) => (
                <li key={m.id} className="rounded-xl border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="bg-primary/5">
                      {t(TOPIC_KEYS[m.topic] ?? TOPIC_KEYS.GENERAL)}
                    </Badge>
                    <p className="text-sm font-semibold">{m.name}</p>
                    <a
                      href={`mailto:${m.email}`}
                      className="text-xs text-primary hover:underline"
                      dir="ltr"
                    >
                      {m.email}
                    </a>
                    <span className="ms-auto text-xs text-muted-foreground">
                      {formatRelative(m.createdAt, lang)}
                    </span>
                  </div>
                  <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                    {m.message}
                  </p>
                  <Button asChild size="sm" variant="ghost" className="mt-2 gap-1.5 text-xs">
                    <a href={`mailto:${m.email}?subject=${encodeURIComponent("CafePulse — reply")}`}>
                      <Mail className="size-3.5" aria-hidden="true" />
                      {t("admin.messages.reply")}
                    </a>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
