"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CafePulseLogo } from "@/components/shared/logo";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";

export function AdminLogin({ currentEmail, onSignOut }: { currentEmail?: string | null; onSignOut: () => void }) {
  const { login } = useAuthStore();
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    const result = await login(email, password, true); // adminPortal scope
    if (!result.ok) {
      setError(result.error ?? t("admin.errorFallback"));
    }
    setSubmitting(false);
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-stone-950 px-4 py-10 text-stone-100">
      {/* warm ambience */}
      <div aria-hidden="true" className="pointer-events-none absolute -top-32 inset-x-0 mx-auto h-96 w-[42rem] rounded-full bg-orange-600/15 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.03)_1px,transparent_1px)] bg-[size:32px_32px]" />

      {/* Language control (this screen keeps its fixed dark espresso styling) */}
      <div className="absolute top-4 end-4 z-10">
        <LanguageSwitcher buttonVariant="ghost" className="border-stone-700 text-stone-300 hover:bg-stone-800/60 hover:text-stone-100" />
      </div>

      <main className="relative z-10 w-full max-w-md space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <CafePulseLogo size="lg" />
          <div className="flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-sm font-medium text-amber-400">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {t("common.adminPortal")}
          </div>
        </div>

        <div className="rounded-2xl border border-stone-800 bg-stone-900/80 p-6 shadow-2xl shadow-black/40 backdrop-blur sm:p-8">
          <h1 className="text-xl font-bold">{t("admin.loginTitle")}</h1>
          <p className="mt-1 text-sm text-stone-400">{t("admin.loginDesc")}</p>

          {currentEmail ? (
            <Alert className="mt-5 border-amber-500/30 bg-amber-500/10 text-amber-300 [&>svg]:text-amber-300">
              <ShieldCheck className="h-4 w-4" />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-amber-200">
                <span>{t("admin.signedInAs", { email: currentEmail })}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onSignOut}
                  className="h-7 border-amber-500/40 bg-transparent text-amber-300 hover:bg-amber-500/10 hover:text-amber-200"
                >
                  {t("common.signOut")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}

          {error ? (
            <Alert variant="destructive" className="mt-5">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="admin-email" className="text-stone-300">
                {t("admin.emailLabel")}
              </Label>
              <Input
                id="admin-email"
                type="email"
                placeholder={t("admin.emailPlaceholder")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                className="border-stone-700 bg-stone-950/60 text-stone-100 placeholder:text-stone-600 focus-visible:ring-amber-500"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="admin-password" className="text-stone-300">
                {t("common.password")}
              </Label>
              <div className="relative">
                <Input
                  id="admin-password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  className="border-stone-700 bg-stone-950/60 pe-10 text-stone-100 placeholder:text-stone-600 focus-visible:ring-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-stone-500 transition-colors hover:text-stone-300"
                  aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <Button
              type="submit"
              disabled={submitting}
              className="h-11 w-full bg-amber-600 text-sm font-semibold text-stone-950 hover:bg-amber-500"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> {t("admin.signingIn")}
                </>
              ) : (
                t("admin.enter")
              )}
            </Button>
          </form>
        </div>

        <div className="text-center">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm text-stone-400 transition-colors hover:text-amber-400"
          >
            <ArrowLeft className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
            {t("admin.backToCafePulse")}
          </Link>
        </div>
      </main>

      <footer className="relative z-10 mt-10 text-xs text-stone-600">{t("admin.footer")}</footer>
    </div>
  );
}
