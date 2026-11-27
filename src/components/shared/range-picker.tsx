"use client";

// Shared date-range selector for the Phase 3 analytics views (Analytics,
// Reports, Margins). Preset quick ranges + a collapsible custom mode with two
// native date inputs. Dependency-free, RTL-safe (logical Tailwind classes).

import { useState } from "react";
import { CalendarRange, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Today as a local YYYY-MM-DD string (no UTC drift). */
export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Adds `days` (may be negative) to a YYYY-MM-DD string, staying local. */
export function addDaysStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** First day of the current month as YYYY-MM-DD. */
export function monthStartStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

type PresetKey = "today" | "last7" | "last30" | "last90" | "month";

export function RangePicker({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}) {
  const { t } = useI18n();
  const [customOpen, setCustomOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState(from);
  const [customTo, setCustomTo] = useState(to);

  const today = todayStr();
  const presets: { key: PresetKey; label: string; from: string; to: string }[] = [
    { key: "today", label: t("range.today"), from: today, to: today },
    { key: "last7", label: t("range.last7"), from: addDaysStr(today, -6), to: today },
    { key: "last30", label: t("range.last30"), from: addDaysStr(today, -29), to: today },
    { key: "last90", label: t("range.last90"), from: addDaysStr(today, -89), to: today },
    { key: "month", label: t("range.thisMonth"), from: monthStartStr(), to: today },
  ];
  const activePreset = presets.find((p) => p.from === from && p.to === to)?.key ?? null;
  const customInvalid =
    !customFrom || !customTo || customFrom > customTo;

  function applyPreset(p: { from: string; to: string }) {
    setCustomOpen(false);
    onChange(p.from, p.to);
  }

  function applyCustom() {
    if (customInvalid) return;
    onChange(customFrom, customTo);
    setCustomOpen(false);
  }

  return (
    <div
      role="group"
      aria-label={t("range.presets")}
      className="w-full space-y-2 print:hidden"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {presets.map((p) => (
          <Button
            key={p.key}
            type="button"
            variant={activePreset === p.key ? "default" : "outline"}
            size="sm"
            aria-pressed={activePreset === p.key}
            className="h-8"
            onClick={() => applyPreset(p)}
          >
            {p.label}
          </Button>
        ))}
        <Button
          type="button"
          variant={activePreset === null && !customOpen ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={activePreset === null}
          className={cn("h-8 gap-1.5", !customOpen && activePreset === null && "border border-dashed")}
          onClick={() => {
            if (!customOpen) {
              // Seed the custom fields with the active range for easy tweaking.
              setCustomFrom(from);
              setCustomTo(to);
            }
            setCustomOpen((v) => !v);
          }}
        >
          <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
          {t("range.custom")}
        </Button>
      </div>

      {customOpen ? (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-dashed bg-muted/40 p-2.5">
          <div className="space-y-1">
            <label htmlFor="range-from" className="block text-xs font-medium text-muted-foreground">
              {t("range.from")}
            </label>
            <Input
              id="range-from"
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-9 w-40"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="range-to" className="block text-xs font-medium text-muted-foreground">
              {t("range.to")}
            </label>
            <Input
              id="range-to"
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-9 w-40"
            />
          </div>
          <Button
            type="button"
            size="sm"
            className="h-9 gap-1.5"
            disabled={customInvalid}
            onClick={applyCustom}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            {t("range.apply")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
