"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, Loader2, ShieldCheck, Sparkles } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { CafePulseLogo } from "@/components/shared/logo";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { DEMO_EMAIL, DEMO_PASSWORD, KITCHEN_DEMO_EMAIL, KITCHEN_DEMO_PASSWORD } from "@/lib/demo";

export function AuthScreen({ mode, onBack, onSwitchMode }: { mode: "login" | "register"; onBack: () => void; onSwitchMode: (mode: "login" | "register") => void }) {
  const { login, register } = useAuthStore();
  const { t } = useI18n();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [cafeName, setCafeName] = useState("");
  const [name, setName] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const result =
        mode === "login"
          ? await login(email, password)
          : await register({ cafeName, name, email, password });
      if (!result.ok) {
        setError(result.error ?? t("auth.errorFallback"));
      }
      // On success the auth store updates and the app shell swaps to the dashboard.
    } finally {
      setSubmitting(false);
    }
  }

  const isLogin = mode === "login";

  const demoAccounts = [
    { label: t("auth.demo.owner"), email: DEMO_EMAIL, password: DEMO_PASSWORD },
    { label: t("auth.demo.kitchen"), email: KITCHEN_DEMO_EMAIL, password: KITCHEN_DEMO_PASSWORD },
  ];

  return (
    <div className="relative flex min-h-screen flex-col bg-muted/40">
      {/* Language + theme controls reachable from the auth screen */}
      <div className="absolute top-4 z-10 flex items-center gap-2 end-4">
        <LanguageSwitcher buttonVariant="ghost" />
        <ThemeToggle variant="ghost" />
      </div>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-md space-y-6">
          <div className="flex justify-center">
            <button type="button" onClick={onBack} className="transition-opacity hover:opacity-80" aria-label={t("auth.backAria")}>
              <CafePulseLogo size="lg" />
            </button>
          </div>

          <Card className="border-border/80 shadow-lg shadow-primary/5">
            <CardHeader className="text-center">
              <CardTitle className="text-2xl">{isLogin ? t("auth.loginTitle") : t("auth.registerTitle")}</CardTitle>
              <CardDescription>
                {isLogin ? t("auth.loginDesc") : t("auth.registerDesc")}
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-4">
              {error ? (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {!isLogin ? (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="cafeName">{t("common.cafeName")}</Label>
                      <Input
                        id="cafeName"
                        placeholder={t("auth.cafeNamePlaceholder")}
                        value={cafeName}
                        onChange={(e) => setCafeName(e.target.value)}
                        autoComplete="organization"
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="name">{t("auth.yourName")}</Label>
                      <Input
                        id="name"
                        placeholder={t("auth.namePlaceholder")}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        autoComplete="name"
                        required
                      />
                    </div>
                  </>
                ) : null}

                <div className="space-y-2">
                  <Label htmlFor="email">{t("common.email")}</Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder={t("auth.emailPlaceholder")}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password">{t("common.password")}</Label>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      placeholder={isLogin ? t("auth.passwordLoginPlaceholder") : t("auth.passwordRegisterPlaceholder")}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete={isLogin ? "current-password" : "new-password"}
                      className="pe-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                      aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button type="submit" className="h-11 w-full text-base" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> {isLogin ? t("auth.signingIn") : t("auth.creatingWorkspace")}
                    </>
                  ) : isLogin ? (
                    t("common.signIn")
                  ) : (
                    t("auth.startTrial")
                  )}
                </Button>
              </form>

              {isLogin ? (
                <div className="space-y-2 rounded-lg border border-dashed bg-muted/50 p-3 text-sm">
                  <p className="flex items-center gap-1.5 font-medium text-muted-foreground">
                    <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" /> {t("auth.demo.title")}
                  </p>
                  <ul className="space-y-1.5">
                    {demoAccounts.map((account) => (
                      <li
                        key={account.email}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold">{account.label}</p>
                          <p className="truncate text-xs text-muted-foreground" dir="ltr">
                            {account.email} / {account.password}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setEmail(account.email);
                            setPassword(account.password);
                          }}
                        >
                          {t("auth.demo.use")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <Separator />

              {/* Dedicated, clearly labeled Admin Portal shortcut (routes to the hidden /super-admin portal) */}
              <div className="space-y-1.5">
                <Link href="/super-admin" className="block" aria-label={t("auth.adminPortalAria")}>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full gap-2 border-amber-500/50 bg-amber-500/5 text-sm font-semibold text-amber-700 hover:bg-amber-500/15 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300"
                  >
                    <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
                    {t("common.adminPortal")}
                  </Button>
                </Link>
                <p className="text-center text-xs text-muted-foreground">{t("auth.adminPortalHint")}</p>
              </div>
            </CardContent>

            <CardFooter className="justify-center">
              <p className="text-sm text-muted-foreground">
                {isLogin ? t("auth.newHere") : t("auth.haveAccount")}{" "}
                <button
                  type="button"
                  onClick={() => onSwitchMode(isLogin ? "register" : "login")}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  {isLogin ? t("auth.goRegister") : t("common.signIn")}
                </button>
              </p>
            </CardFooter>
          </Card>
        </div>
      </main>

      <footer className="mt-auto border-t bg-background">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-4 text-xs text-muted-foreground sm:flex-row">
          <p>{t("auth.footerTagline")}</p>
          <Link
            href="/super-admin"
            className="inline-flex items-center gap-1.5 font-semibold text-amber-700 transition-colors hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {t("common.adminPortal")}
          </Link>
        </div>
      </footer>
    </div>
  );
}
