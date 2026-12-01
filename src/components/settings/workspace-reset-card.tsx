"use client";

// Task 48 — Danger Zone card (Settings): the master "Reset Workspace Data"
// function. Two deliberately irreversible operations, each guarded by a
// strict confirmation dialog (destructive warning banner + typing the café's
// exact name) before the API is called:
//
//   1. CLEAN_SLATE — wipe ALL operational data (orders, invoices, table
//      sessions, stock movements, waste logs, prep suggestions, surplus
//      specials, forecasts, notifications) and zero inventory levels, while
//      PRESERVING tenant configuration, users, tables and menu structure.
//
//   2. RELOAD_DEMO — additionally wipe menu/inventory/smart configuration and
//      re-initialize the default starter categories, sample menu items and
//      seed data (as if the workspace was just registered).
//
// OWNER-only: the API route enforces settings:write; the card is likewise
// rendered for owners only.

import { useState } from "react";
import { AlertTriangle, Eraser, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

type ResetMode = "CLEAN_SLATE" | "RELOAD_DEMO";

export function WorkspaceResetCard({ cafeName }: { cafeName: string }) {
  const { t } = useI18n();
  // Which reset dialog is open (null = closed).
  const [mode, setMode] = useState<ResetMode | null>(null);
  // The typed confirmation phrase — the destructive button stays disabled
  // until it matches the café's exact saved name.
  const [phrase, setPhrase] = useState("");
  const [resetting, setResetting] = useState(false);

  const confirmed = cafeName.trim().length > 0 && phrase.trim() === cafeName.trim();

  function openDialog(next: ResetMode) {
    setPhrase("");
    setMode(next);
  }

  function closeDialog() {
    if (resetting) return; // don't dismiss mid-flight
    setPhrase("");
    setMode(null);
  }

  async function execute() {
    if (!mode || resetting || !confirmed) return;
    setResetting(true);
    const res = await apiPost<{ ok: boolean; mode: ResetMode }>("/api/tenant/reset", {
      mode,
      confirm: "RESET",
    });
    setResetting(false);
    if (res.ok) {
      toast.success(mode === "CLEAN_SLATE" ? t("settings.resetDoneClean") : t("settings.resetDoneDemo"));
      setMode(null);
      // Every dashboard view must refetch fresh data after a wipe.
      setTimeout(() => window.location.reload(), 900);
    } else {
      toast.error(res.error ?? t("settings.resetFailed"));
    }
  }

  return (
    <Card className="border-destructive/40 bg-destructive/5 shadow-sm">
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-base text-destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          {t("settings.resetZone")}
        </CardTitle>
        <p className="text-xs text-muted-foreground">{t("settings.resetZoneHint")}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Option 1 — Clean Slate */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-background/60 p-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <Eraser className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t("settings.resetCleanSlate")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("settings.resetCleanSlateDesc")}</p>
            </div>
          </div>
          <Button variant="destructive" className="gap-2" onClick={() => openDialog("CLEAN_SLATE")}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t("settings.resetCleanSlateBtn")}
          </Button>
        </div>

        {/* Option 2 — Reload Demo Data */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-background/60 p-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <RotateCcw className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t("settings.resetReloadDemo")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("settings.resetReloadDemoDesc")}</p>
            </div>
          </div>
          <Button variant="destructive" className="gap-2" onClick={() => openDialog("RELOAD_DEMO")}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t("settings.resetReloadDemoBtn")}
          </Button>
        </div>
      </CardContent>

      {/* Strict, irreversible-action confirmation dialog */}
      <AlertDialog open={mode !== null} onOpenChange={(open) => (open ? undefined : closeDialog())}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              {mode === "CLEAN_SLATE" ? t("settings.resetDialogCleanTitle") : t("settings.resetDialogDemoTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {mode === "CLEAN_SLATE" ? t("settings.resetDialogCleanDesc") : t("settings.resetDialogDemoDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-semibold tracking-wide text-destructive"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t("settings.resetDialogIrreversible")}
          </div>

          <div className="space-y-2">
            <Label htmlFor="reset-confirm-phrase">
              {t("settings.resetDialogPhrase", { name: cafeName })}
            </Label>
            <Input
              id="reset-confirm-phrase"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder={t("settings.resetDialogPlaceholder")}
              disabled={resetting}
              autoComplete="off"
            />
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetting}>{t("common.cancel")}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={!confirmed || resetting}
              onClick={(e) => {
                e.preventDefault(); // keep the dialog open until the reset resolves
                void execute();
              }}
            >
              {resetting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  {t("settings.resetWorking")}
                </>
              ) : mode === "CLEAN_SLATE" ? (
                t("settings.resetDialogConfirmClean")
              ) : (
                t("settings.resetDialogConfirmDemo")
              )}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
