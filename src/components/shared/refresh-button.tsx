"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";

export function RefreshButton({
  onClick,
  loading,
  label,
  labelKey,
}: {
  onClick: () => void;
  loading: boolean;
  /** Custom label (rare) — normally pass `labelKey` or nothing for the default. */
  label?: string;
  labelKey?: string;
}) {
  const { t } = useI18n();
  const text = label ?? t(labelKey ?? "common.refresh");
  return (
    <Button variant="outline" size="sm" onClick={onClick} disabled={loading} className="gap-2">
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
      {text}
    </Button>
  );
}
