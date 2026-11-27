"use client";

// Phase 2 menu manager — trilingual categories (reorderable) + full item
// table with inline realtime price editing, availability toggles, stock
// badges and image uploads. Every mutation is permission-gated client-side
// with can(); the API remains the real enforcement point.

import { useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ImageOff,
  Pencil,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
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
import { Card, CardContent } from "@/components/ui/card";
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
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { RefreshButton } from "@/components/shared/refresh-button";
import { apiDelete, apiPatch, apiPost, refreshSession } from "@/lib/api";
import { useApiData } from "@/lib/use-api-data";
import { can } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { CategoryDTO, MenuItemDTO } from "@/lib/types";

/* ------------------------------ item dialog form ------------------------------ */

interface ItemFormState {
  name: string;
  nameAr: string;
  nameFr: string;
  description: string;
  descriptionAr: string;
  descriptionFr: string;
  categoryId: string; // "none" = uncategorized
  price: string;
  imageUrl: string;
  available: boolean;
  trackStock: boolean;
  stockCount: string;
  lowStockAt: string;
}

const EMPTY_ITEM_FORM: ItemFormState = {
  name: "",
  nameAr: "",
  nameFr: "",
  description: "",
  descriptionAr: "",
  descriptionFr: "",
  categoryId: "none",
  price: "",
  imageUrl: "",
  available: true,
  trackStock: false,
  stockCount: "0",
  lowStockAt: "5",
};

function itemFormFromItem(item: MenuItemDTO): ItemFormState {
  return {
    name: item.name,
    nameAr: item.nameAr ?? "",
    nameFr: item.nameFr ?? "",
    description: item.description ?? "",
    descriptionAr: item.descriptionAr ?? "",
    descriptionFr: item.descriptionFr ?? "",
    categoryId: item.categoryId ?? "none",
    price: String(item.price),
    imageUrl: item.imageUrl ?? "",
    available: item.available,
    trackStock: item.trackStock,
    stockCount: String(item.stockCount),
    lowStockAt: String(item.lowStockAt),
  };
}

/* ------------------------------ small pieces ------------------------------ */

/** Rounded image thumbnail with a graceful muted fallback. */
function ItemThumb({ item, size = "h-11 w-11" }: { item: MenuItemDTO; size?: string }) {
  // "broken" is DERIVED from the URL it failed for: when a fresh upload swaps
  // item.imageUrl, the mismatch auto-resets the fallback and the new image is
  // re-attempted immediately — no page refresh, no effect cascade.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const broken = brokenUrl !== null && brokenUrl === item.imageUrl;
  const { pick } = useI18n();
  if (!item.imageUrl || broken) {
    return (
      <div
        className={cn(
          "flex shrink-0 items-center justify-center rounded-lg border bg-muted/60 text-muted-foreground/70",
          size
        )}
        aria-hidden="true"
      >
        <ImageOff className="h-4 w-4" />
      </div>
    );
  }
  return (
    <img
      src={item.imageUrl}
      alt={pick(item, "name")}
      className={cn("shrink-0 rounded-lg border object-cover", size)}
      loading="lazy"
      onError={() => setBrokenUrl(item.imageUrl)}
    />
  );
}

/**
 * Live dialog preview for the item image.
 *
 * The error state is DERIVED from the URL it failed for: when the URL
 * changes (upload finished, URL edited, field cleared) the mismatch resets
 * the fallback during render and the new image is re-attempted IMMEDIATELY.
 * The old implementation mutated `style.display` on error, which stuck
 * forever and hid newly uploaded images until a page refresh.
 */
function ImagePreview({ url }: { url: string }) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const broken = brokenUrl !== null && brokenUrl === url;
  if (!url || broken) {
    return <ImageOff className="h-5 w-5 text-muted-foreground/70" aria-hidden="true" />;
  }
  return (
    <img
      src={url}
      alt=""
      className="h-full w-full object-cover"
      onError={() => setBrokenUrl(url)}
    />
  );
}

/* ------------------------------ component ------------------------------ */

export function MenuManager() {
  const { t, pick } = useI18n();

  // Role gating (mirrors the server's permission matrix — the API is the
  // real enforcement point, this only hides controls).
  const role = useAuthStore((s) => s.user?.role);
  const canWrite = can(role, "menu:write");
  const canDelete = can(role, "menu:delete");

  const cats = useApiData<{ categories: CategoryDTO[] }>(
    "/api/tenant/categories",
    t("menu.loadError")
  );
  const itemsData = useApiData<{ items: MenuItemDTO[] }>("/api/tenant/menu", t("menu.loadError"));

  const categories = cats.data?.categories ?? [];
  const items = itemsData.data?.items ?? [];

  const setItems = (updater: (prev: MenuItemDTO[]) => MenuItemDTO[]) => {
    itemsData.setData((prev) => (prev ? { items: updater(prev.items) } : prev));
  };
  const applyItem = (item: MenuItemDTO) => {
    setItems((prev) => prev.map((i) => (i.id === item.id ? item : i)));
  };

  /* -- filters -- */
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const categoryById = useMemo(() => {
    const map = new Map<string, CategoryDTO>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const visibleItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== "all" && (item.categoryId ?? "none") !== categoryFilter) return false;
      if (!q) return true;
      return [item.name, item.nameAr, item.nameFr, item.description]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(q));
    });
  }, [items, query, categoryFilter]);

  /* -- category dialog -- */
  const [catDialog, setCatDialog] = useState<"add" | "edit" | null>(null);
  const [catEditing, setCatEditing] = useState<CategoryDTO | null>(null);
  const [catForm, setCatForm] = useState({ name: "", nameAr: "", nameFr: "" });
  const [catSubmitting, setCatSubmitting] = useState(false);
  const [catDeleting, setCatDeleting] = useState<CategoryDTO | null>(null);

  function openAddCategory() {
    setCatForm({ name: "", nameAr: "", nameFr: "" });
    setCatEditing(null);
    setCatDialog("add");
  }
  function openEditCategory(c: CategoryDTO) {
    setCatForm({ name: c.name, nameAr: c.nameAr ?? "", nameFr: c.nameFr ?? "" });
    setCatEditing(c);
    setCatDialog("edit");
  }

  async function submitCategory(e: React.FormEvent) {
    e.preventDefault();
    if (catSubmitting || !catDialog) return;
    const name = catForm.name.trim();
    if (name.length < 2 || name.length > 60) {
      toast.error(t("menu.nameRequired"));
      return;
    }
    setCatSubmitting(true);
    // Empty strings clear the translation server-side ("" → null); omitting
    // the field would leave it unchanged, which would break clearing in edit mode.
    const payload = { name, nameAr: catForm.nameAr.trim(), nameFr: catForm.nameFr.trim() };
    const res =
      catDialog === "add"
        ? await apiPost<{ category: CategoryDTO }>("/api/tenant/categories", payload)
        : await apiPatch<{ category: CategoryDTO }>(`/api/tenant/categories/${catEditing?.id}`, payload);
    setCatSubmitting(false);
    if (res.ok && res.data) {
      if (catDialog === "add") {
        cats.setData((prev) =>
          prev ? { categories: [...prev.categories, res.data!.category] } : prev
        );
      } else {
        cats.setData((prev) =>
          prev
            ? {
                categories: prev.categories.map((c) =>
                  c.id === res.data!.category.id ? { ...c, ...res.data!.category } : c
                ),
              }
            : prev
        );
      }
      toast.success(t("menu.categorySaved"));
      setCatDialog(null);
    } else {
      toast.error(res.error ?? t("menu.categorySaveFailed"));
    }
  }

  async function deleteCategory() {
    if (!catDeleting) return;
    const target = catDeleting;
    setCatDeleting(null);
    const res = await apiDelete(`/api/tenant/categories/${target.id}`);
    if (res.ok) {
      cats.setData((prev) =>
        prev ? { categories: prev.categories.filter((c) => c.id !== target.id) } : prev
      );
      toast.success(t("menu.categoryDeleted"));
      if (categoryFilter === target.id) setCategoryFilter("all");
    } else if (res.status === 409) {
      toast.error(t("menu.deleteCategoryInUse"));
    } else {
      toast.error(res.error ?? t("menu.categoryDeleteFailed"));
    }
  }

  /** Swap a category with its neighbor (both get each other's sortOrder). */
  async function moveCategory(index: number, dir: -1 | 1) {
    const list = categories;
    const j = index + dir;
    if (j < 0 || j >= list.length) return;
    const a = list[index];
    const b = list[j];
    // Optimistic swap.
    cats.setData((prev) => {
      if (!prev) return prev;
      const next = [...prev.categories];
      [next[index], next[j]] = [next[j], next[index]];
      return { categories: next };
    });
    const [ra, rb] = await Promise.all([
      apiPatch(`/api/tenant/categories/${a.id}`, { sortOrder: b.sortOrder }),
      apiPatch(`/api/tenant/categories/${b.id}`, { sortOrder: a.sortOrder }),
    ]);
    if (!ra.ok || !rb.ok) {
      toast.error(t("menu.reorderFailed"));
      void cats.refresh();
    }
  }

  /* -- item dialog -- */
  const [itemDialogOpen, setItemDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItemDTO | null>(null);
  const [itemForm, setItemForm] = useState<ItemFormState>(EMPTY_ITEM_FORM);
  const [itemSubmitting, setItemSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [itemDeleting, setItemDeleting] = useState<MenuItemDTO | null>(null);

  function openAddItem() {
    setEditingItem(null);
    setItemForm({ ...EMPTY_ITEM_FORM });
    setItemDialogOpen(true);
  }
  function openEditItem(item: MenuItemDTO) {
    setEditingItem(item);
    setItemForm(itemFormFromItem(item));
    setItemDialogOpen(true);
  }

  async function handleImageUpload(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      // Plain fetch (multipart) — NOT apiPost. One silent refresh+retry on 401.
      let res = await fetch("/api/uploads", { method: "POST", body: fd, credentials: "same-origin" });
      if (res.status === 401 && (await refreshSession())) {
        res = await fetch("/api/uploads", { method: "POST", body: fd, credentials: "same-origin" });
      }
      const data = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (res.ok && data?.url) {
        setItemForm((f) => ({ ...f, imageUrl: data.url! }));
      } else {
        toast.error(data?.error ?? t("menu.uploadFailed"));
      }
    } catch {
      toast.error(t("menu.uploadFailed"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function submitItem(e: React.FormEvent) {
    e.preventDefault();
    if (itemSubmitting) return;

    // The API requires the English/base name — when the operator only typed
    // the Arabic name, use it as the base.
    const name = itemForm.name.trim() || itemForm.nameAr.trim();
    if (name.length < 2 || name.length > 60) {
      toast.error(t("menu.nameRequired"));
      return;
    }
    const price = Number(itemForm.price);
    if (!Number.isFinite(price) || price < 0.01 || price > 10000) {
      toast.error(t("menu.priceInvalid"));
      return;
    }

    const payload = {
      name,
      // Empty strings clear the field server-side ("" → null).
      nameAr: itemForm.nameAr.trim(),
      nameFr: itemForm.nameFr.trim(),
      description: itemForm.description.trim(),
      descriptionAr: itemForm.descriptionAr.trim(),
      descriptionFr: itemForm.descriptionFr.trim(),
      categoryId: itemForm.categoryId === "none" ? null : itemForm.categoryId,
      price,
      imageUrl: itemForm.imageUrl.trim(),
      available: itemForm.available,
      trackStock: itemForm.trackStock,
      ...(itemForm.trackStock
        ? {
            stockCount: Math.max(0, Math.trunc(Number(itemForm.stockCount) || 0)),
            lowStockAt: Math.max(0, Math.trunc(Number(itemForm.lowStockAt) || 0)),
          }
        : {}),
    };

    setItemSubmitting(true);
    const res = editingItem
      ? await apiPatch<{ item: MenuItemDTO }>(`/api/tenant/menu/${editingItem.id}`, payload)
      : await apiPost<{ item: MenuItemDTO }>("/api/tenant/menu", payload);
    setItemSubmitting(false);

    if (res.ok && res.data) {
      const saved = res.data.item;
      toast.success(
        editingItem ? t("menu.itemUpdated", { name: pick(saved, "name") }) : t("menu.itemAdded", { name: pick(saved, "name") })
      );
      setItemDialogOpen(false);
      // Apply the server response optimistically FIRST so a freshly uploaded
      // image (or any other change) is visible immediately, then re-fetch to
      // keep the exact (category, sortOrder) ordering from the API.
      if (editingItem) {
        applyItem(saved);
      } else {
        setItems((prev) => [...prev, saved]);
      }
      void itemsData.refresh();
    } else {
      toast.error(res.error ?? t("menu.itemSaveFailed"));
    }
  }

  async function deleteItem() {
    if (!itemDeleting) return;
    const target = itemDeleting;
    setItemDeleting(null);
    const res = await apiDelete(`/api/tenant/menu/${target.id}`);
    if (res.ok) {
      setItems((prev) => prev.filter((i) => i.id !== target.id));
      toast.success(t("menu.itemDeleted", { name: pick(target, "name") }));
    } else {
      toast.error(res.error ?? t("menu.itemDeleteFailed"));
    }
  }

  async function toggleAvailable(item: MenuItemDTO, available: boolean) {
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, available } : i)));
    const res = await apiPatch<{ item: MenuItemDTO }>(`/api/tenant/menu/${item.id}`, { available });
    if (res.ok && res.data) {
      applyItem(res.data.item);
      toast.success(
        available
          ? t("menu.availableOn", { name: pick(item, "name") })
          : t("menu.availableOff", { name: pick(item, "name") })
      );
    } else {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, available: !available } : i)));
      toast.error(res.error ?? t("menu.availableFailed"));
    }
  }

  /* -- inline price editing (realtime price adjustment) -- */
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [savingPriceId, setSavingPriceId] = useState<string | null>(null);

  async function commitPrice(item: MenuItemDTO, draft: string) {
    setPriceDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    const price = Number(draft);
    if (!Number.isFinite(price) || price < 0.01 || price > 10000) {
      toast.error(t("menu.priceInvalid"));
      return;
    }
    if (Math.abs(price - item.price) < 0.005) return; // unchanged

    const previous = item.price;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, price } : i))); // optimistic
    setSavingPriceId(item.id);
    const res = await apiPatch<{ item: MenuItemDTO }>(`/api/tenant/menu/${item.id}`, { price });
    setSavingPriceId(null);
    if (res.ok && res.data) {
      applyItem(res.data.item);
      toast.success(t("menu.priceUpdated", { name: pick(item, "name"), price: res.data.item.price.toFixed(2) }));
    } else {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, price: previous } : i)));
      toast.error(res.error ?? t("menu.priceSaveFailed"));
    }
  }

  /* ------------------------------ render ------------------------------ */

  const catError = cats.error;
  const itemsError = itemsData.error;

  return (
    <section aria-labelledby="menu-heading" className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 id="menu-heading" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
            <UtensilsCrossed className="h-6 w-6 text-primary" aria-hidden="true" /> {t("menu.heading")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {canWrite ? t("menu.subEditable") : t("menu.subReadOnly")}
          </p>
        </div>
        <div className="flex gap-2">
          <RefreshButton onClick={itemsData.refresh} loading={itemsData.refreshing} />
          {canWrite ? (
            <Button className="gap-2" onClick={openAddItem}>
              <Plus className="h-4 w-4" /> {t("menu.addItem")}
            </Button>
          ) : null}
        </div>
      </div>

      {itemsError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{itemsError}</span>
            <Button variant="outline" size="sm" onClick={() => void itemsData.refresh()}>
              {t("common.tryAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* ── Section A: categories ─────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardContent className="space-y-3 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                {t("menu.categories")}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("menu.categoriesSub")}</p>
            </div>
            {canWrite ? (
              <Button variant="outline" size="sm" className="gap-1.5 rounded-full" onClick={openAddCategory}>
                <Plus className="h-3.5 w-3.5" /> {t("menu.addCategory")}
              </Button>
            ) : null}
          </div>

          {catError ? (
            <p className="text-sm text-destructive">{catError}</p>
          ) : cats.loading ? (
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-32 rounded-full" />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("menu.filterAllCategories")}</p>
          ) : (
            <ul className="flex flex-wrap gap-2" aria-label={t("menu.categories")}>
              {categories.map((c, i) => {
                const label = pick(c, "name");
                return (
                  <li
                    key={c.id}
                    className="flex items-center gap-0.5 rounded-full border bg-muted/40 py-1 ps-1.5 pe-1.5"
                  >
                    {canWrite ? (
                      <span className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => void moveCategory(i, -1)}
                          disabled={i === 0}
                          aria-label={t("menu.moveUp")}
                          className="text-muted-foreground/70 hover:text-foreground disabled:opacity-30"
                        >
                          <ChevronUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void moveCategory(i, 1)}
                          disabled={i === categories.length - 1}
                          aria-label={t("menu.moveDown")}
                          className="text-muted-foreground/70 hover:text-foreground disabled:opacity-30"
                        >
                          <ChevronDown className="h-3 w-3" />
                        </button>
                      </span>
                    ) : null}
                    <span className="px-1.5 text-sm font-medium">{label}</span>
                    <Badge variant="secondary" className="h-5 rounded-full px-2 text-[11px] tabular-nums">
                      {c.itemCount}
                    </Badge>
                    {canWrite ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditCategory(c)}
                          aria-label={`${t("common.edit")} ${label}`}
                          className="rounded-full p-1 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setCatDeleting(c)}
                          aria-label={`${t("common.delete")} ${label}`}
                          className="rounded-full p-1 text-muted-foreground/70 transition-colors hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Section B: items ──────────────────────────────────────────────── */}
      <Card className="border-border/80 shadow-sm">
        <CardContent className="p-0">
          {/* filter toolbar */}
          <div className="flex flex-wrap items-center gap-2 border-b p-4">
            <div className="relative min-w-52 flex-1">
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("menu.searchPlaceholder")}
                aria-label={t("menu.searchAria")}
                className="ps-8"
              />
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-44" aria-label={t("menu.fieldCategory")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("menu.filterAllCategories")}</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {pick(c, "name")}
                  </SelectItem>
                ))}
                <SelectItem value="none">{t("menu.uncategorized")}</SelectItem>
              </SelectContent>
            </Select>
            <span className="ms-auto text-xs text-muted-foreground tabular-nums">
              {t("menu.itemsCount", { count: visibleItems.length })}
            </span>
          </div>

          {itemsData.loading ? (
            <div className="space-y-3 p-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <UtensilsCrossed className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{t("menu.empty")}</p>
              {canWrite ? (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={openAddItem}>
                  <Plus className="h-3.5 w-3.5" /> {t("menu.addItem")}
                </Button>
              ) : null}
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Search className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">
                {t("menu.noItemsMatch", { query: query.trim() })}
              </p>
            </div>
          ) : (
            <div className="custom-scrollbar max-h-[65vh] overflow-auto">
              <table className="w-full min-w-160 text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b text-start text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3.5 text-start font-medium sm:ps-6">{t("menu.colItem")}</th>
                    <th className="px-4 py-3.5 text-start font-medium">{t("menu.fieldCategory")}</th>
                    <th className="px-4 py-3.5 text-end font-medium">{t("menu.colPrice")}</th>
                    <th className="px-4 py-3.5 text-center font-medium">{t("menu.colAvailable")}</th>
                    <th className="px-4 py-3.5 text-center font-medium">{t("menu.colStock")}</th>
                    {canWrite || canDelete ? (
                      <th className="px-4 py-3.5 text-end font-medium sm:pe-6">{t("common.actions")}</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((item) => {
                    const localized = pick(item, "name");
                    const category = item.categoryId ? categoryById.get(item.categoryId) : undefined;
                    const lowStock = item.trackStock && item.stockCount <= item.lowStockAt;
                    const soldOut = item.trackStock && item.stockCount <= 0;
                    const draft = priceDrafts[item.id];
                    return (
                      <tr key={item.id} className="border-b transition-colors last:border-0 hover:bg-muted/40">
                        <td className="px-4 py-3 sm:ps-6">
                          <div className="flex items-center gap-3">
                            <ItemThumb item={item} />
                            <div className="min-w-0">
                              <p
                                className={cn(
                                  "truncate font-medium",
                                  !item.available && "text-muted-foreground line-through"
                                )}
                              >
                                {localized}
                              </p>
                              {localized !== item.name ? (
                                <p className="truncate text-xs text-muted-foreground" dir="ltr">
                                  {item.name}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="secondary" className="max-w-40 truncate">
                            {category ? pick(category, "name") : (item.categoryName ?? t("menu.uncategorized"))}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-end">
                          {canWrite ? (
                            <Input
                              type="number"
                              step="0.01"
                              min="0.01"
                              inputMode="decimal"
                              dir="ltr"
                              value={draft ?? String(item.price)}
                              disabled={savingPriceId === item.id}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                              }
                              onBlur={(e) => void commitPrice(item, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  (e.target as HTMLInputElement).blur();
                                }
                              }}
                              aria-label={`${t("menu.colPrice")} — ${localized}`}
                              className="h-8 w-24 text-end tabular-nums"
                            />
                          ) : (
                            <span className="font-medium tabular-nums" dir="ltr">
                              {item.price.toFixed(2)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {canWrite ? (
                            <Switch
                              checked={item.available}
                              onCheckedChange={(v) => void toggleAvailable(item, v)}
                              aria-label={t("menu.toggleAria", { name: localized })}
                            />
                          ) : (
                            <Badge
                              variant="secondary"
                              className={cn(!item.available && "text-muted-foreground line-through")}
                            >
                              {item.available ? t("menu.fieldAvailable") : t("common.hidden")}
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {item.trackStock ? (
                            <Badge
                              variant="outline"
                              className={cn(
                                "font-medium tabular-nums",
                                soldOut
                                  ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400"
                                  : lowStock
                                    ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                    : "border-border bg-muted text-muted-foreground"
                              )}
                            >
                              {soldOut
                                ? t("menu.soldOut")
                                : lowStock
                                  ? `${t("menu.stockLeft", { count: item.stockCount })} · ${t("menu.lowStock")}`
                                  : t("menu.stockLeft", { count: item.stockCount })}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground/50" aria-hidden="true">
                              —
                            </span>
                          )}
                        </td>
                        {canWrite || canDelete ? (
                          <td className="px-4 py-3 sm:pe-6">
                            <div className="flex justify-end gap-1">
                              {canWrite ? (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                                  onClick={() => openEditItem(item)}
                                  aria-label={t("menu.editAria", { name: localized })}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                              ) : null}
                              {canDelete ? (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                  onClick={() => setItemDeleting(item)}
                                  aria-label={t("menu.deleteAria", { name: localized })}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              ) : null}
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

      {/* ── Category add/edit dialog ─────────────────────────────────────── */}
      <Dialog open={catDialog !== null} onOpenChange={(open) => !open && setCatDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {catDialog === "edit" ? t("menu.editCategory") : t("menu.addCategory")}
            </DialogTitle>
            <DialogDescription>{t("menu.addCategoryDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCategory} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="cat-name-ar">{t("menu.nameAr")}</Label>
              <Input
                id="cat-name-ar"
                dir="rtl"
                value={catForm.nameAr}
                onChange={(e) => setCatForm((f) => ({ ...f, nameAr: e.target.value }))}
                maxLength={60}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-name-en">{t("menu.nameEn")}</Label>
              <Input
                id="cat-name-en"
                dir="ltr"
                placeholder="e.g. Espresso"
                value={catForm.name}
                onChange={(e) => setCatForm((f) => ({ ...f, name: e.target.value }))}
                maxLength={60}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cat-name-fr">{t("menu.nameFr")}</Label>
              <Input
                id="cat-name-fr"
                dir="ltr"
                value={catForm.nameFr}
                onChange={(e) => setCatForm((f) => ({ ...f, nameFr: e.target.value }))}
                maxLength={60}
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={catSubmitting} className="gap-2">
                {catSubmitting ? t("common.saving") : t("common.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Category delete confirm ──────────────────────────────────────── */}
      <AlertDialog open={Boolean(catDeleting)} onOpenChange={(open) => !open && setCatDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("menu.deleteCategoryTitle", { name: catDeleting ? pick(catDeleting, "name") : "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {catDeleting && catDeleting.itemCount > 0
                ? t("menu.deleteCategoryInUse")
                : t("menu.deleteCategoryDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void deleteCategory()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Item create/edit dialog ──────────────────────────────────────── */}
      <Dialog open={itemDialogOpen} onOpenChange={setItemDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? t("menu.editItemTitle") : t("menu.addItem")}</DialogTitle>
            <DialogDescription>{t("menu.newItemDesc")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitItem} className="space-y-4">
            {/* trilingual name/description — Arabic tab first */}
            <Tabs defaultValue="ar">
              <TabsList className="w-full">
                <TabsTrigger value="ar" className="flex-1">
                  {t("menu.tabArabic")}
                </TabsTrigger>
                <TabsTrigger value="en" className="flex-1">
                  {t("menu.tabEnglish")}
                </TabsTrigger>
                <TabsTrigger value="fr" className="flex-1">
                  {t("menu.tabFrench")}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="ar" className="mt-3 space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="item-name-ar">{t("menu.fieldName")}</Label>
                  <Input
                    id="item-name-ar"
                    dir="rtl"
                    value={itemForm.nameAr}
                    onChange={(e) => setItemForm((f) => ({ ...f, nameAr: e.target.value }))}
                    maxLength={60}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="item-desc-ar">{t("menu.fieldDescriptionOptional")}</Label>
                  <Textarea
                    id="item-desc-ar"
                    dir="rtl"
                    rows={2}
                    value={itemForm.descriptionAr}
                    onChange={(e) => setItemForm((f) => ({ ...f, descriptionAr: e.target.value }))}
                    maxLength={300}
                  />
                </div>
              </TabsContent>
              <TabsContent value="en" className="mt-3 space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="item-name-en">{t("menu.fieldName")}</Label>
                  <Input
                    id="item-name-en"
                    dir="ltr"
                    placeholder="e.g. Honey Oat Latte"
                    value={itemForm.name}
                    onChange={(e) => setItemForm((f) => ({ ...f, name: e.target.value }))}
                    maxLength={60}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="item-desc-en">{t("menu.fieldDescriptionOptional")}</Label>
                  <Textarea
                    id="item-desc-en"
                    dir="ltr"
                    rows={2}
                    value={itemForm.description}
                    onChange={(e) => setItemForm((f) => ({ ...f, description: e.target.value }))}
                    maxLength={300}
                  />
                </div>
              </TabsContent>
              <TabsContent value="fr" className="mt-3 space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="item-name-fr">{t("menu.fieldName")}</Label>
                  <Input
                    id="item-name-fr"
                    dir="ltr"
                    value={itemForm.nameFr}
                    onChange={(e) => setItemForm((f) => ({ ...f, nameFr: e.target.value }))}
                    maxLength={60}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="item-desc-fr">{t("menu.fieldDescriptionOptional")}</Label>
                  <Textarea
                    id="item-desc-fr"
                    dir="ltr"
                    rows={2}
                    value={itemForm.descriptionFr}
                    onChange={(e) => setItemForm((f) => ({ ...f, descriptionFr: e.target.value }))}
                    maxLength={300}
                  />
                </div>
              </TabsContent>
            </Tabs>

            {/* category + price */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="item-category">{t("menu.fieldCategory")}</Label>
                <Select
                  value={itemForm.categoryId}
                  onValueChange={(v) => setItemForm((f) => ({ ...f, categoryId: v }))}
                >
                  <SelectTrigger id="item-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("menu.uncategorized")}</SelectItem>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {pick(c, "name")}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="item-price">{t("menu.fieldPrice")}</Label>
                <Input
                  id="item-price"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="10000"
                  inputMode="decimal"
                  dir="ltr"
                  placeholder="4.50"
                  value={itemForm.price}
                  onChange={(e) => setItemForm((f) => ({ ...f, price: e.target.value }))}
                  required
                />
              </div>
            </div>

            {/* image: upload + URL fallback + live preview */}
            <div className="space-y-2">
              <Label>{t("menu.sectionImage")}</Label>
              <div className="flex items-start gap-3">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/60">
                  <ImagePreview url={itemForm.imageUrl} />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleImageUpload(file);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-2"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploading ? t("menu.uploading") : t("menu.uploadImage")}
                  </Button>
                  <Input
                    dir="ltr"
                    placeholder={t("menu.imageUrl")}
                    value={itemForm.imageUrl}
                    onChange={(e) => setItemForm((f) => ({ ...f, imageUrl: e.target.value }))}
                    aria-label={t("menu.imageUrl")}
                  />
                  <p className="text-xs text-muted-foreground">{t("menu.uploadHint")}</p>
                </div>
              </div>
            </div>

            {/* availability */}
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div>
                <Label htmlFor="item-available" className="text-sm font-medium">
                  {t("menu.fieldAvailable")}
                </Label>
                <p className="text-xs text-muted-foreground">{t("menu.availableHint")}</p>
              </div>
              <Switch
                id="item-available"
                checked={itemForm.available}
                onCheckedChange={(v) => setItemForm((f) => ({ ...f, available: v }))}
              />
            </div>

            {/* stock tracking */}
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="item-track-stock" className="text-sm font-medium">
                    {t("menu.fieldTrackStock")}
                  </Label>
                  <p className="text-xs text-muted-foreground">{t("menu.trackStockHint")}</p>
                </div>
                <Switch
                  id="item-track-stock"
                  checked={itemForm.trackStock}
                  onCheckedChange={(v) => setItemForm((f) => ({ ...f, trackStock: v }))}
                />
              </div>
              {itemForm.trackStock ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="item-stock-count">{t("menu.fieldStockCount")}</Label>
                    <Input
                      id="item-stock-count"
                      type="number"
                      min="0"
                      step="1"
                      dir="ltr"
                      value={itemForm.stockCount}
                      onChange={(e) => setItemForm((f) => ({ ...f, stockCount: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="item-low-stock">{t("menu.fieldLowStockAt")}</Label>
                    <Input
                      id="item-low-stock"
                      type="number"
                      min="0"
                      step="1"
                      dir="ltr"
                      value={itemForm.lowStockAt}
                      onChange={(e) => setItemForm((f) => ({ ...f, lowStockAt: e.target.value }))}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setItemDialogOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button type="submit" disabled={itemSubmitting || uploading} className="gap-2">
                {itemSubmitting
                  ? t("common.saving")
                  : editingItem
                    ? t("common.save")
                    : t("menu.addItem")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── Item delete confirm ──────────────────────────────────────────── */}
      <AlertDialog open={Boolean(itemDeleting)} onOpenChange={(open) => !open && setItemDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("menu.deleteItemTitle", { name: itemDeleting ? pick(itemDeleting, "name") : "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("menu.deleteItemDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void deleteItem()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
