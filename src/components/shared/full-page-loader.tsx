"use client";

import { CafePulseLogo } from "@/components/shared/logo";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function FullPageLoader({
  labelKey,
  label,
  dark = false,
}: {
  labelKey?: string;
  label?: string;
  dark?: boolean;
}) {
  const { t } = useI18n();
  const text = label ?? t(labelKey ?? "common.preparingWorkspace");
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex min-h-screen flex-col items-center justify-center gap-6",
        dark ? "bg-stone-950 text-stone-100" : "bg-background text-foreground"
      )}
    >
      <CafePulseLogo size="lg" />
      <div className="flex items-center gap-2" aria-hidden="true">
        <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-primary [animation-delay:-0.3s]" />
        <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-primary [animation-delay:-0.15s]" />
        <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-primary" />
      </div>
      <p className={cn("text-sm", dark ? "text-stone-400" : "text-muted-foreground")}>{text}</p>
    </div>
  );
}
