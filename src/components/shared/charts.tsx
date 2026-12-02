"use client";

// Lightweight dependency-free charts (warm CafePulse palette).

import { cn } from "@/lib/utils";
import { useMemo } from "react";

export interface BarDatum {
  label: string;
  value: number;
  hint?: string;
}

export function MiniBarChart({
  data,
  formatValue,
  className,
  barClassName = "bg-gradient-to-t from-orange-600/80 to-amber-400",
  ariaLabel,
}: {
  data: BarDatum[];
  formatValue?: (v: number) => string;
  className?: string;
  barClassName?: string;
  ariaLabel?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className={cn("flex h-44 items-end gap-2 sm:gap-3", className)} role="img" aria-label={ariaLabel}>
      {data.map((d, i) => {
        const pct = Math.round((d.value / max) * 100);
        return (
          <div key={`${d.label}-${i}`} className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5">
            <span className="text-[11px] font-semibold text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
              {formatValue ? formatValue(d.value) : d.value}
            </span>
            <div
              className={cn(
                "w-full max-w-10 rounded-t-md transition-all duration-300 group-hover:brightness-110",
                barClassName,
                d.value === 0 && "bg-muted"
              )}
              style={{ height: `${Math.max(d.value === 0 ? 3 : 8, pct)}%` }}
              title={`${d.hint ?? d.label}: ${formatValue ? formatValue(d.value) : d.value}`}
            />
            <span className="truncate text-[11px] text-muted-foreground">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export interface DonutDatum {
  label: string;
  value: number;
  color: string; // any CSS color
}

export function DonutChart({
  data,
  centerLabel,
  centerValue,
  ariaLabel,
  formatValue,
}: {
  data: DonutDatum[];
  centerLabel?: string;
  centerValue?: string;
  ariaLabel?: string;
  /** Optional legend formatter (e.g. localized money) — raw value by default. */
  formatValue?: (v: number) => string;
}) {
  const total = useMemo(() => data.reduce((s, d) => s + d.value, 0), [data]);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offsetAccum = 0;

  return (
    <div className="flex flex-wrap items-center justify-center gap-6">
      <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0" role="img" aria-label={ariaLabel}>
        <circle cx="70" cy="70" r={radius} fill="none" stroke="currentColor" className="text-muted/40" strokeWidth="16" />
        {total > 0 &&
          data.map((d, i) => {
            const fraction = d.value / total;
            const dash = fraction * circumference;
            const el = (
              <circle
                key={i}
                cx="70"
                cy="70"
                r={radius}
                fill="none"
                stroke={d.color}
                strokeWidth="16"
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offsetAccum}
                transform="rotate(-90 70 70)"
                strokeLinecap="butt"
              />
            );
            offsetAccum += dash;
            return el;
          })}
        <text x="70" y="66" textAnchor="middle" className="fill-foreground text-xl font-bold" style={{ fontSize: "20px" }}>
          {centerValue ?? total}
        </text>
        {centerLabel ? (
          <text x="70" y="84" textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: "10px" }}>
            {centerLabel}
          </text>
        ) : null}
      </svg>
      <ul className="space-y-2 text-sm">
        {data.map((d, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: d.color }} aria-hidden="true" />
            <span className="text-muted-foreground">{d.label}</span>
            <span className="font-semibold tabular-nums" dir="ltr">
              {formatValue ? formatValue(d.value) : d.value}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
