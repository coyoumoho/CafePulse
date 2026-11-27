import { Coffee } from "lucide-react";
import { cn } from "@/lib/utils";

export function CafePulseLogo({ size = "md", className }: { size?: "sm" | "md" | "lg"; className?: string }) {
  const box = size === "sm" ? "h-7 w-7 rounded-lg" : size === "lg" ? "h-11 w-11 rounded-xl" : "h-9 w-9 rounded-lg";
  const icon = size === "sm" ? "h-4 w-4" : size === "lg" ? "h-6 w-6" : "h-5 w-5";
  const text = size === "sm" ? "text-base" : size === "lg" ? "text-2xl" : "text-lg";
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className={cn("flex shrink-0 items-center justify-center bg-primary text-primary-foreground shadow-sm", box)}>
        <Coffee className={icon} aria-hidden="true" />
      </span>
      <span className={cn("font-bold tracking-tight", text)}>
        Cafe<span className="text-primary">Pulse</span>
      </span>
    </span>
  );
}
