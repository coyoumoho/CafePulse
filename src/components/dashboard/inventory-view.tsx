"use client";

// Phase 3 inventory manager — ingredients CRUD with restock/adjust stock
// movements, per-item recipe editor (ingredient lines + direct cost) and the
// movement log. Every write control is hidden from STAFF (inventory:write);
// the API remains the real enforcement point.

import { useMemo, useState } from "react";
import {
  Boxes,
  History,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  UtensilsCrossed,
  PackagePlus,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiDelete, apiPatch, apiPost, apiPut } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { formatMoney, formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  INGREDIENT_UNITS,
  type IngredientDTO,
  type IngredientUnit,
  type RecipeDTO,
  type StockMovementDTO,
  type TenantSettingsDTO,
} from "@/lib/types";

/* ------------------------------ helpers ------------------------------ */

const REASON_KEYS: Record<string, string> = {
  RESTOCK: "inventory.movementRestock",
  ORDER: "inventory.movementOrder",
  ADJUSTMENT: "inventory.movementAdjustment",
  WASTE: "inventory.movementWaste",
};

const REASON_STYLES: Record<string, string> = {
  RESTOCK: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  ORDER: "bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/30",
  ADJUSTMENT: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
  WASTE: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30",
};

function unitKey(unit: string): string {
  return unit === "g" ? "inventory.unitG" : unit === "ml" ? "inventory.unitMl" : "inventory.unitUnit";
}

interface IngredientFormState {
  name: string;
  nameAr: string;
  nameFr: string;
  unit: IngredientUnit;
  unitCost: string;
  stockQty: string;
  lowStockAt: string;
}

const EMPTY_INGREDIENT_FORM: IngredientFormState = {
  name: "",
  nameAr: "",
  nameFr: "",
  unit: "g",
  unitCost: "",
  stockQty: "0",
  lowStockAt: "0",
};

interface RecipeLineDraft {
  ingredientId: string;
  qty: string;
}

/* ------------------------------ view ------------------------------ */

export function InventoryView() {
  const { t, lang, pick } = useI18n();
  const role = useAuthStore((s) => s.user?.role);
  const canWrite = can(role, "inventory:write");

  const ingredientsData = useApiData<{ ingredients: IngredientDTO[] }>(
    "/api/tenant/inventory/ingredients",
    t("inventory.loadError")
  );
  const movementsData = useApiData<{ movements: StockMovementDTO[] }>(
    "/api/tenant/inventory/movements?limit=60",
    t("inventory.loadError")
  );
  const recipesData = useApiData<{ recipes: RecipeDTO[] }>(
    "/api/tenant/inventory/recipes",
    t("inventory.loadError")
  );
  // Tenant currency for money formatting (falls back to USD while loading).
  const { data: settingsRes } = useApiData<{ settings: TenantSettingsDTO }>("/api/tenant/settings");

  const ingredients = ingredientsData.data?.ingredients ?? [];
  const movements = movementsData.data?.movements ?? [];
  const recipes = recipesData.data?.recipes ?? [];
  const currency = settingsRes?.settings.currency ?? "USD";
  const money = (value: number) => formatMoney(value, currency, lang);

  const ingredientById = useMemo(
    () => new Map(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );
  const lowIngredients = useMemo(() => ingredients.filter((i) => i.isLow), [ingredients]);

  const anyLoading =
    (ingredientsData.loading && !ingredientsData.data) ||
    (movementsData.loading && !movementsData.data) ||
    (recipesData.loading && !recipesData.data);
  const firstError =
    ingredientsData.error ?? movementsData.error ?? recipesData.error ?? null;
  const anyRefreshing =
    ingredientsData.refreshing || movementsData.refreshing || recipesData.refreshing;

  function refreshAll() {
    void ingredientsData.refresh();
    void movementsData.refresh();
    void recipesData.refresh();
  }

  /* -- ingredient add/edit dialog -- */
  const [ingDialog, setIngDialog] = useState<"add" | "edit" | null>(null);
  const [ingEditing, setIngEditing] = useState<IngredientDTO | null>(null);
  const [ingForm, setIngForm] = useState<IngredientFormState>(EMPTY_INGREDIENT_FORM);
  const [ingSubmitting, setIngSubmitting] = useState(false);

  function openAddIngredient() {
    setIngEditing(null);
    setIngForm({ ...EMPTY_INGREDIENT_FORM });
    setIngDialog("add");
  }

  function openEditIngredient(ing: IngredientDTO) {
    setIngEditing(ing);
    setIngForm({
      name: ing.name,
      nameAr: ing.nameAr ?? "",
      nameFr: ing.nameFr ?? "",
      unit: (INGREDIENT_UNITS as readonly string[]).includes(ing.unit)
        ? (ing.unit as IngredientUnit)
        : "g",
      unitCost: String(ing.unitCost),
      stockQty: String(ing.stockQty),
      lowStockAt: String(ing.lowStockAt),
    });
    setIngDialog("edit");
  }

  async function submitIngredient(e: React.FormEvent) {
    e.preventDefault();
    if (ingSubmitting || !ingDialog) return;
    const name = ingForm.name.trim();
    if (name.length < 2 || name.length > 60) {
      toast.error(t("inventory.nameRequired"));
      return;
    }
    const unitCost = Number(ingForm.unitCost);
    if (!Number.isFinite(unitCost) || unitCost < 0) {
      toast.error(t("inventory.costInvalid"));
      return;
    }
    const payload = {
      name,
      // Empty strings clear the translation server-side ("" → null).
      nameAr: ingForm.nameAr.trim(),
      nameFr: ingForm.nameFr.trim(),
      unit: ingForm.unit,
      unitCost,
      stockQty: Math.max(0, Number(ingForm.stockQty) || 0),
      lowStockAt: Math.max(0, Number(ingForm.lowStockAt) || 0),
    };
    setIngSubmitting(true);
    const res = ingEditing
      ? await apiPatch(`/api/tenant/inventory/ingredients/${ingEditing.id}`, payload)
      : await apiPost("/api/tenant/inventory/ingredients", payload);
    setIngSubmitting(false);
    if (res.ok) {
      toast.success(t("inventory.saved"));
      setIngDialog(null);
      void ingredientsData.refresh();
      void movementsData.refresh(); // stock changes create movements
    } else {
      toast.error(res.error ?? t("inventory.saveFailed"));
    }
  }

  /* -- ingredient delete -- */
  const [ingDeleting, setIngDeleting] = useState<IngredientDTO | null>(null);

  async function deleteIngredient() {
    if (!ingDeleting) return;
    const target = ingDeleting;
    setIngDeleting(null);
    const res = await apiDelete(`/api/tenant/inventory/ingredients/${target.id}`);
    if (res.ok) {
      toast.success(t("inventory.deleted"));
      void ingredientsData.refresh();
      void recipesData.refresh(); // recipe lines referencing it are gone
    } else {
      toast.error(res.error ?? t("inventory.loadError"));
    }
  }

  /* -- restock dialog -- */
  const [restocking, setRestocking] = useState<IngredientDTO | null>(null);
  const [restockForm, setRestockForm] = useState({ qty: "", note: "" });
  const [restockBusy, setRestockBusy] = useState(false);

  function openRestock(ing: IngredientDTO) {
    setRestockForm({ qty: "", note: "" });
    setRestocking(ing);
  }

  async function submitRestock(e: React.FormEvent) {
    e.preventDefault();
    if (!restocking || restockBusy) return;
    const qty = Number(restockForm.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error(t("inventory.restockQty"));
      return;
    }
    const target = restocking;
    setRestockBusy(true);
    const res = await apiPost("/api/tenant/inventory/restock", {
      ingredientId: target.id,
      qty,
      note: restockForm.note.trim(),
    });
    setRestockBusy(false);
    if (res.ok) {
      toast.success(t("inventory.restockDone"));
      setRestocking(null);
      void ingredientsData.refresh();
      void movementsData.refresh();
    } else {
      toast.error(res.error ?? t("inventory.restockFailed"));
    }
  }

  /* -- adjust dialog -- */
  const [adjusting, setAdjusting] = useState<IngredientDTO | null>(null);
  const [adjustForm, setAdjustForm] = useState({ newQty: "", note: "" });
  const [adjustBusy, setAdjustBusy] = useState(false);

  function openAdjust(ing: IngredientDTO) {
    setAdjustForm({ newQty: String(ing.stockQty), note: "" });
    setAdjusting(ing);
  }

  async function submitAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjusting || adjustBusy) return;
    const newQty = Number(adjustForm.newQty);
    if (!Number.isFinite(newQty) || newQty < 0) {
      toast.error(t("inventory.adjustNewQty"));
      return;
    }
    const target = adjusting;
    setAdjustBusy(true);
    const res = await apiPost("/api/tenant/inventory/adjust", {
      ingredientId: target.id,
      newQty,
      note: adjustForm.note.trim(),
    });
    setAdjustBusy(false);
    if (res.ok) {
      toast.success(t("inventory.adjustDone"));
      setAdjusting(null);
      void ingredientsData.refresh();
      void movementsData.refresh();
    } else {
      toast.error(res.error ?? t("inventory.adjustFailed"));
    }
  }

  /* -- recipe editor dialog -- */
  const [recipeEditing, setRecipeEditing] = useState<RecipeDTO | null>(null);
  const [recipeLines, setRecipeLines] = useState<RecipeLineDraft[]>([]);
  const [directCost, setDirectCost] = useState("");
  const [recipeSaving, setRecipeSaving] = useState(false);

  function openRecipe(recipe: RecipeDTO) {
    setRecipeEditing(recipe);
    setRecipeLines(recipe.lines.map((l) => ({ ingredientId: l.ingredientId, qty: String(l.qty) })));
    setDirectCost(recipe.unitCost != null ? String(recipe.unitCost) : "");
  }

  function lineCost(line: RecipeLineDraft): number {
    const ing = ingredientById.get(line.ingredientId);
    if (!ing) return 0;
    return (Number(line.qty) || 0) * ing.unitCost;
  }

  const recipeTotal =
    recipeLines.length > 0
      ? recipeLines.reduce((s, l) => s + lineCost(l), 0)
      : Math.max(0, Number(directCost) || 0);

  async function submitRecipe(e: React.FormEvent) {
    e.preventDefault();
    if (!recipeEditing || recipeSaving) return;
    const target = recipeEditing;
    const lines = recipeLines
      .map((l) => ({ ingredientId: l.ingredientId, qty: Number(l.qty) || 0 }))
      .filter((l) => l.ingredientId && l.qty > 0);
    setRecipeSaving(true);
    const res = await apiPut(`/api/tenant/inventory/recipes/${target.menuItemId}`, {
      lines,
      unitCost: directCost.trim() === "" ? null : Math.max(0, Number(directCost) || 0),
    });
    setRecipeSaving(false);
    if (res.ok) {
      toast.success(t("inventory.recipeSaved"));
      setRecipeEditing(null);
      void recipesData.refresh();
    } else {
      toast.error(res.error ?? t("inventory.recipeFailed"));
    }
  }

  /* ------------------------------ render ------------------------------ */

  return (
    <section aria-labelledby="inventory-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1
            id="inventory-heading"
            className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl"
          >
            <Boxes className="h-6 w-6 text-primary" aria-hidden="true" /> {t("inventory.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("inventory.subtitle")}</p>
        </div>
        <RefreshButton onClick={refreshAll} loading={anyRefreshing} />
      </div>

      {/* ── Low-stock banner ─────────────────────────────────────────────── */}
      {!anyLoading && !firstError && ingredients.length > 0 ? (
        lowIngredients.length > 0 ? (
          <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300">
            <TriangleAlert aria-hidden="true" />
            <AlertDescription className="text-amber-800 dark:text-amber-300">
              <span className="font-medium">
                {t("inventory.lowStockBanner", { count: lowIngredients.length })}
              </span>
              <span className="block text-xs">
                {lowIngredients.map((i) => pick(i, "name")).join(" · ")}
              </span>
            </AlertDescription>
          </Alert>
        ) : (
          <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
            <span
              className="h-2 w-2 rounded-full bg-emerald-500"
              aria-hidden="true"
            />
            {t("inventory.healthy")}
          </p>
        )
      ) : null}

      {firstError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{firstError}</span>
            <Button variant="outline" size="sm" onClick={refreshAll}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* ── Ingredients table ────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
          <div>
            <CardTitle className="text-base">{t("inventory.title")}</CardTitle>
            <CardDescription>{t("inventory.subtitle")}</CardDescription>
          </div>
          {canWrite ? (
            <Button size="sm" className="gap-1.5" onClick={openAddIngredient}>
              <Plus className="h-4 w-4" aria-hidden="true" /> {t("inventory.addIngredient")}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          {ingredientsData.loading && !ingredientsData.data ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : ingredients.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Boxes className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("inventory.empty")}</p>
              {canWrite ? (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={openAddIngredient}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />{" "}
                  {t("inventory.addIngredient")}
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="custom-scrollbar max-h-96 overflow-auto print:max-h-none print:overflow-visible">
              <table className="w-full min-w-160 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                      {t("inventory.colIngredient")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-start font-medium">
                      {t("inventory.colUnit")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("inventory.colUnitCost")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("inventory.colStock")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-end font-medium sm:table-cell">
                      {t("inventory.colThreshold")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-end font-medium md:table-cell">
                      {t("inventory.colUsedIn")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-center font-medium">
                      {t("inventory.colStatus")}
                    </th>
                    {canWrite ? (
                      <th scope="col" className="px-4 py-3.5 text-end font-medium sm:pe-6">
                        {t("inventory.colActions")}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {ingredients.map((ing) => {
                    const localized = pick(ing, "name");
                    return (
                      <tr key={ing.id} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                        <td className="px-4 py-3 sm:ps-6">
                          <p className="truncate font-medium">{localized}</p>
                          {localized !== ing.name ? (
                            <p className="truncate text-xs text-muted-foreground" dir="ltr">
                              {ing.name}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                          {t(unitKey(ing.unit))}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-end tabular-nums">
                          {money(ing.unitCost)}
                        </td>
                        <td
                          className={cn(
                            "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums",
                            (ing.isLow || ing.stockQty < 0) &&
                              "text-red-600 dark:text-red-400"
                          )}
                        >
                          {formatNumber(ing.stockQty, lang)}
                          <span className="ms-1 text-xs font-normal text-muted-foreground">
                            {ing.unit}
                          </span>
                        </td>
                        <td className="hidden px-4 py-3 text-end tabular-nums text-muted-foreground sm:table-cell">
                          {formatNumber(ing.lowStockAt, lang)}
                        </td>
                        <td className="hidden px-4 py-3 text-end text-muted-foreground md:table-cell">
                          {t("inventory.usedIn", { count: ing.usedInCount })}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <Badge
                            variant="outline"
                            className={cn(
                              "font-medium",
                              ing.isLow
                                ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            )}
                          >
                            {ing.isLow ? t("inventory.statusLow") : t("inventory.statusOk")}
                          </Badge>
                        </td>
                        {canWrite ? (
                          <td className="px-4 py-3 sm:pe-6">
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-emerald-600"
                                onClick={() => openRestock(ing)}
                                aria-label={`${t("inventory.restock")} — ${localized}`}
                                title={t("inventory.restock")}
                              >
                                <PackagePlus className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                                onClick={() => openAdjust(ing)}
                                aria-label={`${t("inventory.adjust")} — ${localized}`}
                                title={t("inventory.adjust")}
                              >
                                <SlidersHorizontal className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                                onClick={() => openEditIngredient(ing)}
                                aria-label={`${t("common.edit")} — ${localized}`}
                                title={t("common.edit")}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                onClick={() => setIngDeleting(ing)}
                                aria-label={`${t("common.delete")} — ${localized}`}
                                title={t("common.delete")}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Recipes ──────────────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <UtensilsCrossed className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("inventory.recipesTitle")}
          </CardTitle>
          <CardDescription>{t("inventory.recipesHint")}</CardDescription>
        </CardHeader>
        <CardContent>
          {recipesData.loading && !recipesData.data ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : recipes.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("inventory.recipesHint")}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {recipes.map((recipe) => {
                const hasRecipe = recipe.lines.length > 0 || recipe.unitCost != null;
                return (
                  <div
                    key={recipe.menuItemId}
                    className="flex items-center gap-3 rounded-lg border bg-card p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{pick(recipe, "name")}</p>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                        <span>
                          {t("margins.colPrice")}:{" "}
                          <span className="font-medium text-foreground tabular-nums">
                            {money(recipe.price)}
                          </span>
                        </span>
                        <span>
                          {t("inventory.totalCost")}:{" "}
                          <span className="font-medium text-foreground tabular-nums">
                            {money(recipe.costPerServing)}
                          </span>
                        </span>
                      </div>
                    </div>
                    {!hasRecipe ? (
                      <Badge variant="secondary" className="shrink-0 text-muted-foreground">
                        {t("inventory.noRecipe")}
                      </Badge>
                    ) : null}
                    {canWrite ? (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                        onClick={() => openRecipe(recipe)}
                        aria-label={`${t("common.edit")} — ${t("inventory.recipes")} — ${pick(recipe, "name")}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Movements log ────────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4.5 w-4.5 text-primary" aria-hidden="true" />
            {t("inventory.movements")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {movementsData.loading && !movementsData.data ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : movements.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <History className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("inventory.noMovements")}</p>
            </div>
          ) : (
            <div className="custom-scrollbar max-h-96 overflow-auto print:max-h-none print:overflow-visible">
              <table className="w-full min-w-140 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:ps-6">
                      {t("inventory.colWhen")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-start font-medium">
                      {t("inventory.colIngredient")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-end font-medium">
                      {t("inventory.colDelta")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-center font-medium">
                      {t("inventory.colReason")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3.5 text-start font-medium md:table-cell">
                      {t("inventory.colNote")}
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-start font-medium sm:pe-6">
                      {t("inventory.colBy")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => {
                    const ing = ingredientById.get(m.ingredientId);
                    const reasonKey = REASON_KEYS[m.reason];
                    return (
                      <tr key={m.id} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground sm:ps-6">
                          {formatRelative(m.createdAt, lang)}
                        </td>
                        <td className="max-w-44 truncate px-4 py-3 font-medium">
                          {ing ? pick(ing, "name") : m.ingredientName}
                        </td>
                        <td
                          className={cn(
                            "whitespace-nowrap px-4 py-3 text-end font-medium tabular-nums",
                            m.delta > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : m.delta < 0
                                ? "text-red-600 dark:text-red-400"
                                : "text-muted-foreground"
                          )}
                          dir="ltr"
                        >
                          {m.delta > 0 ? "+" : m.delta < 0 ? "−" : ""}
                          {formatNumber(Math.abs(m.delta), lang)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <Badge
                            variant="outline"
                            className={cn(
                              "font-medium",
                              REASON_STYLES[m.reason] ??
                                "border-border bg-muted text-muted-foreground"
                            )}
                          >
                            {reasonKey ? t(reasonKey) : m.reason}
                          </Badge>
                        </td>
                        <td className="hidden max-w-52 truncate px-4 py-3 text-muted-foreground md:table-cell">
                          {m.note ?? "—"}
                        </td>
                        <td className="max-w-36 truncate px-4 py-3 text-muted-foreground sm:pe-6">
                          {m.actorName}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Ingredient add/edit dialog ───────────────────────────────────── */}
      <Dialog open={ingDialog !== null} onOpenChange={(open) => !open && setIngDialog(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {ingDialog === "edit"
                ? t("inventory.editIngredient")
                : t("inventory.addIngredient")}
            </DialogTitle>
            <DialogDescription>{t("inventory.subtitle")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitIngredient} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ing-name">{t("inventory.nameLabel")}</Label>
              <Input
                id="ing-name"
                dir="ltr"
                placeholder="e.g. Oat Milk"
                value={ingForm.name}
                onChange={(e) => setIngForm((f) => ({ ...f, name: e.target.value }))}
                maxLength={60}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ing-name-ar">{t("inventory.nameArLabel")}</Label>
                <Input
                  id="ing-name-ar"
                  dir="rtl"
                  value={ingForm.nameAr}
                  onChange={(e) => setIngForm((f) => ({ ...f, nameAr: e.target.value }))}
                  maxLength={60}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ing-name-fr">{t("inventory.nameFrLabel")}</Label>
                <Input
                  id="ing-name-fr"
                  dir="ltr"
                  value={ingForm.nameFr}
                  onChange={(e) => setIngForm((f) => ({ ...f, nameFr: e.target.value }))}
                  maxLength={60}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ing-unit">{t("inventory.unitLabel")}</Label>
              <Select
                value={ingForm.unit}
                onValueChange={(v) =>
                  setIngForm((f) => ({ ...f, unit: v as IngredientUnit }))
                }
              >
                <SelectTrigger id="ing-unit" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {INGREDIENT_UNITS.map((u) => (
                    <SelectItem key={u} value={u}>
                      {t(unitKey(u))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="ing-cost">{t("inventory.unitCostLabel")}</Label>
                <Input
                  id="ing-cost"
                  type="number"
                  inputMode="decimal"
                  step="0.001"
                  min="0"
                  dir="ltr"
                  value={ingForm.unitCost}
                  onChange={(e) => setIngForm((f) => ({ ...f, unitCost: e.target.value }))}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ing-stock">{t("inventory.stockLabel")}</Label>
                <Input
                  id="ing-stock"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  dir="ltr"
                  value={ingForm.stockQty}
                  onChange={(e) => setIngForm((f) => ({ ...f, stockQty: e.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ing-threshold">{t("inventory.thresholdLabel")}</Label>
                <Input
                  id="ing-threshold"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  dir="ltr"
                  value={ingForm.lowStockAt}
                  onChange={(e) => setIngForm((f) => ({ ...f, lowStockAt: e.target.value }))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={ingSubmitting} className="gap-2">
                {ingSubmitting ? t("common.saving") : t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Restock dialog ───────────────────────────────────────────────── */}
      <Dialog open={Boolean(restocking)} onOpenChange={(open) => !open && setRestocking(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {t("inventory.restockTitle", {
                name: restocking ? pick(restocking, "name") : "",
              })}
            </DialogTitle>
            <DialogDescription>{t("inventory.restock")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitRestock} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="restock-qty">{t("inventory.restockQty")}</Label>
              <Input
                id="restock-qty"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                dir="ltr"
                value={restockForm.qty}
                onChange={(e) => setRestockForm((f) => ({ ...f, qty: e.target.value }))}
                required
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="restock-note">{t("inventory.restockNote")}</Label>
              <Input
                id="restock-note"
                value={restockForm.note}
                onChange={(e) => setRestockForm((f) => ({ ...f, note: e.target.value }))}
                maxLength={120}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={restockBusy} className="gap-2">
                {restockBusy ? t("common.saving") : t("inventory.restock")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Adjust dialog ────────────────────────────────────────────────── */}
      <Dialog open={Boolean(adjusting)} onOpenChange={(open) => !open && setAdjusting(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {t("inventory.adjustTitle", { name: adjusting ? pick(adjusting, "name") : "" })}
            </DialogTitle>
            <DialogDescription>{t("inventory.adjust")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitAdjust} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="adjust-qty">{t("inventory.adjustNewQty")}</Label>
              <Input
                id="adjust-qty"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                dir="ltr"
                value={adjustForm.newQty}
                onChange={(e) => setAdjustForm((f) => ({ ...f, newQty: e.target.value }))}
                required
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="adjust-note">{t("inventory.restockNote")}</Label>
              <Input
                id="adjust-note"
                value={adjustForm.note}
                onChange={(e) => setAdjustForm((f) => ({ ...f, note: e.target.value }))}
                maxLength={120}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={adjustBusy} className="gap-2">
                {adjustBusy ? t("common.saving") : t("inventory.adjust")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Ingredient delete confirm ────────────────────────────────────── */}
      <AlertDialog open={Boolean(ingDeleting)} onOpenChange={(open) => !open && setIngDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inventory.deleteConfirmTitle", {
                name: ingDeleting ? pick(ingDeleting, "name") : "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("inventory.deleteConfirmDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void deleteIngredient()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Recipe editor dialog ─────────────────────────────────────────── */}
      <Dialog open={Boolean(recipeEditing)} onOpenChange={(open) => !open && setRecipeEditing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {t("inventory.recipeFor", {
                name: recipeEditing ? pick(recipeEditing, "name") : "",
              })}
            </DialogTitle>
            <DialogDescription>{t("inventory.recipesHint")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitRecipe} className="space-y-4">
            {/* current ingredient lines */}
            <div className="space-y-2.5">
              {recipeLines.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                  {t("inventory.directCostHint")}
                </p>
              ) : (
                recipeLines.map((line, i) => {
                  const ing = ingredientById.get(line.ingredientId);
                  const cost = lineCost(line);
                  return (
                    <div
                      key={`${line.ingredientId}-${i}`}
                      className="flex flex-wrap items-end gap-2 rounded-lg border p-2.5"
                    >
                      <div className="min-w-40 flex-1 space-y-1">
                        <Label htmlFor={`recipe-line-ing-${i}`} className="text-xs">
                          {t("inventory.colIngredient")}
                        </Label>
                        <Select
                          value={line.ingredientId}
                          onValueChange={(v) =>
                            setRecipeLines((prev) =>
                              prev.map((l, idx) => (idx === i ? { ...l, ingredientId: v } : l))
                            )
                          }
                        >
                          <SelectTrigger id={`recipe-line-ing-${i}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ingredients.map((opt) => (
                              <SelectItem key={opt.id} value={opt.id}>
                                {pick(opt, "name")} ({t(unitKey(opt.unit))})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="w-28 space-y-1">
                        <Label htmlFor={`recipe-line-qty-${i}`} className="text-xs">
                          {t("inventory.qtyPerServing")}
                        </Label>
                        <Input
                          id={`recipe-line-qty-${i}`}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min="0"
                          dir="ltr"
                          value={line.qty}
                          onChange={(e) =>
                            setRecipeLines((prev) =>
                              prev.map((l, idx) => (idx === i ? { ...l, qty: e.target.value } : l))
                            )
                          }
                        />
                      </div>
                      <div className="w-24 pb-2 text-end">
                        <p className="text-xs text-muted-foreground">{t("inventory.lineCost")}</p>
                        <p className="text-sm font-semibold tabular-nums" dir="ltr">
                          {money(cost)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          setRecipeLines((prev) => prev.filter((_, idx) => idx !== i))
                        }
                        aria-label={`${t("common.delete")} — ${
                          ing ? pick(ing, "name") : t("inventory.colIngredient")
                        }`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={ingredients.length === 0}
                onClick={() =>
                  setRecipeLines((prev) => [
                    ...prev,
                    { ingredientId: ingredients[0]?.id ?? "", qty: "" },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t("inventory.addLine")}
              </Button>
              <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-3 py-2">
                <span className="text-sm font-medium">{t("inventory.totalCost")}</span>
                <span className="text-base font-bold tabular-nums" dir="ltr">
                  {money(recipeTotal)}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="recipe-direct-cost">{t("inventory.directCost")}</Label>
              <Input
                id="recipe-direct-cost"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                dir="ltr"
                placeholder={t("inventory.directCostHint")}
                value={directCost}
                onChange={(e) => setDirectCost(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("inventory.directCostHint")}</p>
            </div>

            <DialogFooter>
              <Button type="submit" disabled={recipeSaving} className="gap-2">
                {recipeSaving ? t("common.saving") : t("inventory.saveRecipe")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
