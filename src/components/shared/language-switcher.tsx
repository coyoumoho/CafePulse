"use client";

// Language switcher — DropdownMenu with a Globe icon, a checkmark on the
// active language and an accessible label. Two visual variants:
// - "icon"  (default): compact icon button for navbars/headers
// - "block"           : full-width labelled button for sidebars/footers

import { Check, ChevronsUpDown, Globe } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import { LANGS } from "@/lib/i18n/translations";
import { cn } from "@/lib/utils";

export function LanguageSwitcher({
  variant = "icon",
  align = "end",
  className,
  buttonVariant = "outline",
}: {
  variant?: "icon" | "block";
  align?: "start" | "center" | "end";
  className?: string;
  buttonVariant?: "ghost" | "outline";
}) {
  const { lang, setLang, t } = useI18n();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {variant === "block" ? (
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "w-full justify-start gap-3 text-muted-foreground",
              className
            )}
            aria-label={t("lang.switch")}
          >
            <Globe className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
            <span className="truncate text-sm font-medium">
              {t(`lang.${lang}`)}
            </span>
            <ChevronsUpDown
              className="ms-auto h-4 w-4 shrink-0 opacity-60"
              aria-hidden="true"
            />
          </Button>
        ) : (
          <Button
            variant={buttonVariant}
            size="icon"
            className={cn("size-9", className)}
            aria-label={t("lang.switch")}
          >
            <Globe className="h-4.5 w-4.5" aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-40">
        {LANGS.map((code) => (
          <DropdownMenuItem
            key={code}
            onClick={() => setLang(code)}
            aria-checked={code === lang}
            className="justify-between gap-4"
          >
            <span>{t(`lang.${code}`)}</span>
            {code === lang ? (
              <Check className="h-4 w-4 text-primary" aria-hidden="true" />
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
