"use client";

// Theme toggle (next-themes). Hydration-safe: until hydration completes and
// `resolvedTheme` is known, it renders a placeholder Moon icon (matching the
// SSR light default) so server and client markup stay identical. The
// "is hydrated" flag comes from useSyncExternalStore (server snapshot false,
// client snapshot true) — no state is set inside an effect.

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const emptySubscribe = () => () => {};

/** false during SSR and the hydration render, true afterwards. */
function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function ThemeToggle({
  variant = "outline",
  className,
}: {
  variant?: "ghost" | "outline";
  className?: string;
}) {
  const { t } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const hydrated = useIsHydrated();

  const isDark = resolvedTheme === "dark";
  const label = isDark ? t("theme.toLight") : t("theme.toDark");

  return (
    <Button
      type="button"
      variant={variant}
      size="icon"
      className={cn("size-9", className)}
      aria-label={label}
      title={label}
      onClick={() => setTheme(isDark ? "light" : "dark")}
    >
      {hydrated && resolvedTheme ? (
        isDark ? (
          <Sun className="h-4.5 w-4.5" aria-hidden="true" />
        ) : (
          <Moon className="h-4.5 w-4.5" aria-hidden="true" />
        )
      ) : (
        <Moon className="h-4.5 w-4.5" aria-hidden="true" />
      )}
    </Button>
  );
}
