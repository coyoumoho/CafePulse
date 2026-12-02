"use client";

// "Contact Us" page (اتصل بنا) — the single support surface for the whole
// platform. Every inquiry (technical support, billing/subscription, setup help
// or general questions) is routed to the platform support inbox
// (touilebabdelmounim74@gmail.com):
//
//   • the form stores the message with its topic and notifies the Super Admin
//   • the direct click-to-email button opens the visitor's mail client on the
//     same address — one tap, no forms
//
// Reached from the landing main navigation, the landing footer and the
// dashboard's expired-trial gate.

import { useState } from "react";
import { ArrowLeft, CalendarClock, CheckCircle2, Loader2, Mail, Phone, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CafePulseLogo } from "@/components/landing/navbar";
import { LandingFooter } from "@/components/landing/footer";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { SUPPORT_EMAIL } from "@/lib/subscription";
import { ADMIN_SMS_PHONE } from "@/lib/admin-phone";
import { useI18n } from "@/lib/i18n";

const TOPIC_OPTIONS = ["TECHNICAL", "BILLING", "SETUP", "GENERAL"] as const;
type Topic = (typeof TOPIC_OPTIONS)[number];

async function postJson(path: string, body: unknown): Promise<Response> {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function ContactView({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState<Topic>("TECHNICAL");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    try {
      const res = await postJson("/api/public/contact", {
        name: name.trim(),
        email: email.trim(),
        topic,
        message: message.trim(),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        toast.error(data?.error ?? t("contact.form.submitFailed") ?? "Failed to send");
        return;
      }
      setSent(true);
    } catch {
      toast.error(t("contact.form.submitFailed"));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* Compact header — back to the landing page. */}
      <header className="sticky top-0 z-40 w-full border-b bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-2 rounded-lg p-1 transition-colors hover:bg-accent"
            aria-label={t("contact.back")}
          >
            <ArrowLeft className="size-4.5 rtl:-scale-x-100" aria-hidden="true" />
            <CafePulseLogo />
          </button>
          <div className="flex items-center gap-1">
            <LanguageSwitcher buttonVariant="ghost" />
            <ThemeToggle variant="ghost" />
          </div>
        </div>
      </header>

      <main className="flex-1">
        <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
          {/* Page header */}
          <div className="mx-auto max-w-2xl text-center">
            <span className="mx-auto flex size-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <Mail className="size-7" aria-hidden="true" />
            </span>
            <h1 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
              {t("contact.title")}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
              {t("contact.subtitle", { email: SUPPORT_EMAIL })}
            </p>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            {/* Contact form */}
            <Card className="border-2 shadow-sm">
              <CardContent className="p-6 sm:p-8">
                {sent ? (
                  <div className="flex min-h-72 flex-col items-center justify-center text-center">
                    <span className="flex size-16 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="size-8" aria-hidden="true" />
                    </span>
                    <h2 className="mt-4 text-xl font-semibold">{t("contact.sent.title")}</h2>
                    <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
                      {t("contact.sent.body")}
                    </p>
                    <Button
                      variant="outline"
                      className="mt-6"
                      onClick={() => {
                        setSent(false);
                        setMessage("");
                      }}
                    >
                      {t("contact.sent.another")}
                    </Button>
                  </div>
                ) : (
                  <form onSubmit={submit} className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="contact-name">{t("contact.form.name")}</Label>
                        <Input
                          id="contact-name"
                          required
                          minLength={2}
                          maxLength={80}
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder={t("contact.form.namePlaceholder")}
                          autoComplete="name"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="contact-email">{t("contact.form.email")}</Label>
                        <Input
                          id="contact-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder={t("contact.form.emailPlaceholder")}
                          autoComplete="email"
                          dir="ltr"
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-topic">{t("contact.form.topic")}</Label>
                      <Select value={topic} onValueChange={(v) => setTopic(v as Topic)}>
                        <SelectTrigger id="contact-topic" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TOPIC_OPTIONS.map((option) => (
                            <SelectItem key={option} value={option}>
                              {t(`contact.topic.${option}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="contact-message">{t("contact.form.message")}</Label>
                      <Textarea
                        id="contact-message"
                        required
                        minLength={10}
                        maxLength={2000}
                        rows={6}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder={t("contact.form.messagePlaceholder")}
                      />
                    </div>
                    <Button type="submit" size="lg" className="w-full gap-2" disabled={sending}>
                      {sending ? (
                        <Loader2 className="size-4.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="size-4.5" aria-hidden="true" />
                      )}
                      {sending ? t("contact.form.sending") : t("contact.form.submit")}
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>

            {/* Direct contact channels — the support email AND the admin
                phone, side by side: one tap each (mailto / tel). */}
            <div className="space-y-6">
              <Card className="border-amber-500/40 bg-amber-500/5 shadow-sm">
                <CardContent className="p-6">
                  <h2 className="text-base font-semibold">{t("contact.direct.title")}</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {t("contact.direct.body")}
                  </p>
                  <Button asChild className="mt-4 w-full gap-2">
                    <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("CafePulse support")}`}>
                      <Mail className="size-4" aria-hidden="true" />
                      {t("contact.direct.button")}
                    </a>
                  </Button>
                  <p className="mt-3 break-all text-center text-xs font-medium text-primary" dir="ltr">
                    {SUPPORT_EMAIL}
                  </p>
                </CardContent>
              </Card>

              {/* #54 — the administrative phone line, displayed prominently
                  alongside the support email: payment verification,
                  onboarding assistance, rapid manual activation. */}
              <Card className="border-emerald-500/40 bg-emerald-500/5 shadow-sm">
                <CardContent className="p-6">
                  <h2 className="text-base font-semibold">{t("contact.phone.title")}</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {t("contact.phone.body")}
                  </p>
                  <Button asChild variant="outline" className="mt-4 w-full gap-2 border-emerald-500/40 hover:bg-emerald-500/10">
                    <a href={`tel:${ADMIN_SMS_PHONE}`}>
                      <Phone className="size-4" aria-hidden="true" />
                      {t("contact.phone.button")}
                    </a>
                  </Button>
                  <p className="mt-3 text-center text-xs font-medium text-emerald-700 dark:text-emerald-400" dir="ltr">
                    {ADMIN_SMS_PHONE}
                  </p>
                </CardContent>
              </Card>

              <Card className="shadow-sm">
                <CardContent className="flex items-center gap-4 p-6">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    <CalendarClock className="size-5.5" aria-hidden="true" />
                  </span>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {t("contact.responseTime")}
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </main>

      <LandingFooter onContact={() => window.scrollTo({ top: 0, behavior: "smooth" })} />
    </div>
  );
}
