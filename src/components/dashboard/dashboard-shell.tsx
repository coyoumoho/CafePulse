"use client";

import { useState } from "react";
import {
  BadgePercent,
  Boxes,
  BrainCircuit,
  ChefHat,
  ClipboardList,
  Coffee,
  FileBarChart,
  Gift,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu as MenuIcon,
  Moon,
  QrCode,
  ReceiptText,
  Recycle,
  Settings2,
  Sun,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { PlanBadge, TenantStatusBadge, UserRoleBadge } from "@/components/shared/status-badges";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { CafePulseLogo } from "@/components/shared/logo";
import { Overview } from "@/components/dashboard/overview";
import { AnalyticsView } from "@/components/dashboard/analytics-view";
import { ReportsView } from "@/components/dashboard/reports-view";
import { MarginsView } from "@/components/dashboard/margins-view";
import { SmartView } from "@/components/dashboard/smart-view";
import { WasteView } from "@/components/dashboard/waste-view";
import { LoyaltyView } from "@/components/dashboard/loyalty-view";
import { InventoryView } from "@/components/dashboard/inventory-view";
import { MenuManager } from "@/components/dashboard/menu-manager";
import { OrdersBoard } from "@/components/dashboard/orders-board";
import { WaiterView } from "@/components/dashboard/waiter-view";
import { TablesManager } from "@/components/dashboard/tables-manager";
import { InvoicesView } from "@/components/dashboard/invoices-view";
import { SettingsView } from "@/components/dashboard/settings-view";
import { StaffManager } from "@/components/dashboard/staff-manager";
import { useAuthStore } from "@/store/auth";
import { can } from "@/lib/permissions";
import { useI18n } from "@/lib/i18n";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { SubscriptionGate } from "@/components/dashboard/trial-banner";
import type { LucideIcon } from "lucide-react";

function NavItem({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
        active
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
      )}
    >
      <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
      {label}
    </button>
  );
}

function SidebarContent({ route, navigate, onNavigate }: { route: string; navigate: (to: string) => void; onNavigate?: () => void }) {
  const { user, tenant, logout } = useAuthStore();
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useI18n();

  const go = (to: string) => {
    navigate(to);
    onNavigate?.();
  };

  const items: { icon: LucideIcon; label: string; target: string }[] = [
    { icon: LayoutDashboard, label: t("nav.overview"), target: "dashboard" },
    // Phase 3 — analytics, financial reports & margins (OWNER + MANAGER via
    // analytics:read; the API enforces the same gate server-side).
    ...(can(user?.role, "analytics:read")
      ? [
          { icon: LineChart, label: t("nav.analytics"), target: "dashboard/analytics" },
          { icon: FileBarChart, label: t("nav.reports"), target: "dashboard/reports" },
          { icon: BadgePercent, label: t("nav.margins"), target: "dashboard/margins" },
        ]
      : []),
    // Phase 4 — Smart Module (demand forecast + dynamic pricing) for roles
    // with smart:read; the API enforces the same gate server-side.
    ...(can(user?.role, "smart:read")
      ? [{ icon: BrainCircuit, label: t("nav.smart"), target: "dashboard/smart" }]
      : []),
    // Phase 5 — Waste Tracking (scale/POS intake, prep plan, surplus
    // specials); visible to every workspace role via waste:read.
    ...(can(user?.role, "waste:read")
      ? [{ icon: Recycle, label: t("nav.waste"), target: "dashboard/waste" }]
      : []),
    // Phase 8 — Digital Loyalty & Rewards program (members, rewards catalog,
    // redemption ledger); management-level via loyalty:read.
    ...(can(user?.role, "loyalty:read")
      ? [{ icon: Gift, label: t("nav.loyalty"), target: "dashboard/loyalty" }]
      : []),
    { icon: UtensilsCrossed, label: t("nav.menu"), target: "dashboard/menu" },
    { icon: ClipboardList, label: t("nav.orders"), target: "dashboard/orders" },
    // Phase 7 — waiter-assisted ordering: every workspace role can enter
    // orders on behalf of guests (orders:write covers OWNER/MANAGER/STAFF).
    { icon: Coffee, label: t("nav.floor"), target: "dashboard/floor" },
    { icon: QrCode, label: t("nav.tables"), target: "dashboard/tables" },
    { icon: ReceiptText, label: t("nav.invoices"), target: "dashboard/invoices" },
    // Phase 3 — inventory & recipes (visible to every workspace role).
    ...(can(user?.role, "inventory:read")
      ? [{ icon: Boxes, label: t("nav.inventory"), target: "dashboard/inventory" }]
      : []),
    // Settings is visible to owners + managers (the API allows owners to
    // PATCH; managers get the read-only rendering inside the view).
    ...(user?.role === "OWNER" || user?.role === "MANAGER"
      ? [{ icon: Settings2, label: t("nav.settings"), target: "dashboard/settings" }]
      : []),
    // Team (user management) is visible to Owners only — the API behind it
    // is locked to the OWNER role regardless of what the UI renders.
    ...(user?.role === "OWNER" ? [{ icon: Users, label: t("nav.team"), target: "dashboard/team" }] : []),
  ];

  const isActive = (target: string) =>
    target === "dashboard" ? route === "dashboard" || route === "" : route === target;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b px-5">
        <button type="button" onClick={() => go("dashboard")} aria-label={t("dash.homeAria")}>
          <CafePulseLogo size="sm" />
        </button>
        {/* Phase 6 — persistent notification bell with live unread badge */}
        <NotificationBell onNavigate={(link) => link && navigate(link)} />
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-3">
        <div className="px-2 pb-3 pt-2">
          <p className="truncate text-sm font-semibold">{tenant?.name ?? t("dash.myCafe")}</p>
          <p className="truncate text-xs text-muted-foreground" dir="ltr">
            /{tenant?.slug ?? "workspace"}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {tenant ? <TenantStatusBadge status={tenant.status} /> : null}
            {tenant ? <PlanBadge plan={tenant.plan} /> : null}
          </div>
        </div>
        <nav aria-label={t("dash.navAria")} className="space-y-1">
          {items.map((item) => (
            <NavItem
              key={item.target}
              icon={item.icon}
              label={item.label}
              active={isActive(item.target)}
              onClick={() => go(item.target)}
            />
          ))}
        </nav>
      </div>

      <div className="shrink-0 space-y-1 border-t p-3">
        <Button
          className="mb-2 w-full justify-start gap-3"
          onClick={() => go("kitchen")}
          aria-label={t("dash.kitchenAria")}
        >
          <ChefHat className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
          {t("dash.kitchenDisplay")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-3 text-muted-foreground"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          <Moon className="h-4.5 w-4.5 dark:hidden" aria-hidden="true" />
          <Sun className="hidden h-4.5 w-4.5 dark:block" aria-hidden="true" />
          <span className="dark:hidden">{t("theme.darkMode")}</span>
          <span className="hidden dark:inline">{t("theme.lightMode")}</span>
        </Button>
        <LanguageSwitcher variant="block" />
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <Avatar className="h-9 w-9 border">
            <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">
              {initials(user?.name ?? t("common.cafeUser"))}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{user?.name}</p>
            {user?.role ? <UserRoleBadge role={user.role} /> : null}
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={async () => {
              await logout();
              go("");
            }}
            aria-label={t("common.signOut")}
            className="text-muted-foreground hover:text-destructive"
          >
            <LogOut className="h-4.5 w-4.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

export function DashboardShell({ route, navigate }: { route: string; navigate: (to: string) => void }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user } = useAuthStore();
  const { t, isRTL } = useI18n();

  return (
    <div className="flex h-screen overflow-hidden bg-background print:h-auto print:overflow-visible">
      <aside className="hidden w-64 shrink-0 border-e bg-sidebar lg:flex lg:flex-col print:hidden">
        <SidebarContent route={route} navigate={navigate} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b bg-background px-4 lg:hidden print:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t("dash.openNav")}>
                <MenuIcon className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side={isRTL ? "right" : "left"} className="w-72 bg-sidebar p-0">
              <SheetTitle className="sr-only">{t("dash.navAria")}</SheetTitle>
              <SidebarContent route={route} navigate={navigate} onNavigate={() => setMobileOpen(false)} />
            </SheetContent>
          </Sheet>
          <CafePulseLogo size="sm" />
          <div className="flex items-center gap-1">
            {/* Phase 6 — persistent notification bell with live unread badge */}
            <NotificationBell onNavigate={(link) => link && navigate(link)} />
            <Avatar className="h-8 w-8 border">
              <AvatarFallback className="bg-primary/10 text-[11px] font-semibold text-primary">
                {initials(user?.name ?? t("common.cafeUser"))}
              </AvatarFallback>
            </Avatar>
          </div>
        </header>

        <main className="custom-scrollbar flex-1 overflow-y-auto print:h-auto print:overflow-visible">
          <div className="mx-auto w-full max-w-6xl p-4 sm:p-6 lg:p-8">
            <SubscriptionGate onContact={() => navigate("contact")}>
            {route === "dashboard/analytics" ? (
              <AnalyticsView />
            ) : route === "dashboard/reports" ? (
              <ReportsView />
            ) : route === "dashboard/margins" ? (
              <MarginsView />
            ) : route === "dashboard/smart" ? (
              <SmartView />
            ) : route === "dashboard/waste" ? (
              <WasteView />
            ) : route === "dashboard/loyalty" ? (
              <LoyaltyView />
            ) : route === "dashboard/inventory" ? (
              <InventoryView />
            ) : route === "dashboard/menu" ? (
              <MenuManager />
            ) : route === "dashboard/orders" ? (
              <OrdersBoard />
            ) : route === "dashboard/floor" ? (
              <WaiterView />
            ) : route === "dashboard/tables" ? (
              <TablesManager />
            ) : route === "dashboard/invoices" ? (
              <InvoicesView />
            ) : route === "dashboard/settings" ? (
              <SettingsView />
            ) : route === "dashboard/team" ? (
              <StaffManager />
            ) : (
              <Overview />
            )}
            </SubscriptionGate>
          </div>
        </main>
      </div>
    </div>
  );
}
