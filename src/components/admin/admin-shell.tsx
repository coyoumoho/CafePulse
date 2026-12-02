"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, Building2, ExternalLink, HandCoins, LayoutDashboard, LogOut, Menu as MenuIcon, MessageSquareText, ScrollText } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { CafePulseLogo } from "@/components/shared/logo";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { AdminOverview } from "@/components/admin/admin-overview";
import { TenantsTable } from "@/components/admin/tenants-table";
import { AuditLogView } from "@/components/admin/audit-log-view";
import { PaymentsTable } from "@/components/admin/payments-table";
import { MessagesInbox } from "@/components/admin/messages-inbox";
import { AlertsFeed, AlertsNavBadge } from "@/components/admin/alerts-feed";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

export type AdminView = "overview" | "alerts" | "tenants" | "payments" | "messages" | "audit";

function AdminSidebarContent({ view, setView, onNavigate }: { view: AdminView; setView: (v: AdminView) => void; onNavigate?: () => void }) {
  const { user, logout } = useAuthStore();
  const { t } = useI18n();

  const NAV: { id: AdminView; label: string; icon: LucideIcon }[] = [
    { id: "overview", label: t("admin.nav.overview"), icon: LayoutDashboard },
    // #54 — multi-channel immediate alerts: live-polling badge toasts the
    // instant a new registration / payment dispatch arrives.
    { id: "alerts", label: t("admin.nav.alerts"), icon: Bell },
    { id: "tenants", label: t("admin.nav.tenants"), icon: Building2 },
    { id: "payments", label: t("admin.nav.payments"), icon: HandCoins },
    { id: "messages", label: t("admin.nav.messages"), icon: MessageSquareText },
    { id: "audit", label: t("admin.nav.audit"), icon: ScrollText },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center border-b px-5">
        <CafePulseLogo size="sm" />
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-3">
        <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-primary/80">
          {t("admin.platformControl")}
        </p>
        <nav aria-label={t("admin.navAria")} className="space-y-1">
          {NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setView(item.id);
                onNavigate?.();
              }}
              aria-current={view === item.id ? "page" : undefined}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                view === item.id
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              )}
            >
              <item.icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
              {item.label}
              {item.id === "alerts" ? <AlertsNavBadge /> : null}
            </button>
          ))}
        </nav>
      </div>

      <div className="shrink-0 space-y-1 border-t p-3">
        <div className="flex items-center gap-1">
          <LanguageSwitcher variant="block" className="flex-1" />
          <ThemeToggle variant="ghost" />
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-3 text-muted-foreground"
          onClick={() => {
            window.location.href = "/";
          }}
        >
          <ExternalLink className="h-4.5 w-4.5" aria-hidden="true" />
          {t("admin.viewPublicSite")}
        </Button>
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <Avatar className="h-9 w-9 border">
            <AvatarFallback className="bg-primary/15 text-xs font-semibold text-primary">
              {initials(user?.name ?? t("admin.fallbackUser"))}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user?.name}</p>
            <p className="truncate text-xs text-muted-foreground">{t("status.role.superAdmin")}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={async () => {
              await logout();
            }}
            aria-label={t("admin.signOutAria")}
            className="text-muted-foreground hover:text-destructive"
          >
            <LogOut className="h-4.5 w-4.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

export function AdminShell() {
  const [view, setView] = useState<AdminView>("overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useAuthStore();
  const { t, isRTL } = useI18n();

  return (
    // The admin portal follows the global theme (toggle in the sidebar footer).
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <aside className="hidden w-64 shrink-0 flex-col border-e bg-sidebar lg:flex">
        <AdminSidebarContent view={view} setView={setView} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between border-b bg-background px-4 lg:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t("admin.openNav")}>
                <MenuIcon className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side={isRTL ? "right" : "left"} className="w-72 bg-sidebar p-0">
              <SheetTitle className="sr-only">{t("admin.navAria")}</SheetTitle>
              <AdminSidebarContent view={view} setView={setView} onNavigate={() => setMobileOpen(false)} />
            </SheetContent>
          </Sheet>
          <CafePulseLogo size="sm" />
          <Avatar className="h-8 w-8 border">
            <AvatarFallback className="bg-primary/15 text-[11px] font-semibold text-primary">
              {initials(user?.name ?? t("admin.fallbackUser"))}
            </AvatarFallback>
          </Avatar>
        </header>

        <main className="custom-scrollbar flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-7xl p-4 sm:p-6 lg:p-8">
            {view === "alerts" ? (
              <AlertsFeed onOpenTenants={() => setView("tenants")} />
            ) : view === "tenants" ? (
              <TenantsTable />
            ) : view === "payments" ? (
              <PaymentsTable />
            ) : view === "messages" ? (
              <MessagesInbox />
            ) : view === "audit" ? (
              <AuditLogView />
            ) : (
              <AdminOverview onOpenTenants={() => setView("tenants")} />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
