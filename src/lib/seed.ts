// CafePulse database seeding (Phase 3):
// - Guarantees the permanent platform Super Admin exists with the configured credentials
//   (self-healing: re-elevates / re-enables / re-passwords it on every boot)
// - On a fresh database, seeds demo café tenants: trilingual menus with photos,
//   QR tables, historical + live orders, and thermal-printable invoices
// - Phase 3: seeds ingredients + recipes + stock movements for every tenant and
//   backfills payment methods on pre-Phase-3 paid orders (idempotent upgrades)
// - Exports seedTenantStarterData() so every newly registered café starts with a
//   sample menu, tables, orders and a starter ingredient inventory

import { randomBytes } from "crypto";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { ensureWeatherCoverage } from "@/lib/weather";
import { analyzeIngredientWaste, analyzeMenuWaste, loadRecipeIndex } from "@/lib/waste";

export const DEMO_OWNER_PASSWORD = "demo1234!";

let seedPromise: Promise<void> | null = null;

/** Lazily seeds the database. Safe to call on every request; runs at most once per process. */
export function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null; // allow a retry on the next request if seeding failed
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const email = (process.env.SUPER_ADMIN_EMAIL || "Touilebabdelmounim74@gmail.com").toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD || "shwikik74!";

  const existing = await db.user.findUnique({ where: { email } });
  const passwordOk = existing ? await verifyPassword(password, existing.passwordHash) : false;

  if (!existing) {
    await db.user.create({
      data: {
        email,
        name: "Platform Super Admin",
        role: "SUPER_ADMIN",
        passwordHash: await hashPassword(password),
      },
    });
  } else if (existing.role !== "SUPER_ADMIN" || !existing.isActive || !passwordOk) {
    // The super admin is permanent: keep it elevated, active, and its credential working.
    await db.user.update({
      where: { id: existing.id },
      data: {
        role: "SUPER_ADMIN",
        isActive: true,
        ...(passwordOk ? {} : { passwordHash: await hashPassword(password) }),
      },
    });
  }

  const tenantCount = await db.tenant.count();
  if (tenantCount === 0) {
    await seedDemoTenants();
  }

  // Phase 3 upgrade path — also covers databases seeded before Phase 3 existed.
  await upgradeTenantsForPhase3();

  // Phase 4 upgrade path — Smart Module (weather, events, rules, rich history).
  await upgradeTenantsForPhase4();

  // Phase 5 upgrade path — Waste Tracking history (scale/POS logs with real
  // recipe-standard analysis snapshots).
  await upgradeTenantsForPhase5();

  // Phase 8 upgrade path — Digital Loyalty & Rewards starter catalog
  // (+ demo members for the flagship demo café).
  await upgradeTenantsForLoyalty();
}

/* ------------------------------ shared helpers ------------------------------ */

function daysAgo(n: number, hourOffset = 0): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000 - hourOffset * 60 * 60 * 1000);
}

function minutesAgo(n: number): Date {
  return new Date(Date.now() - n * 60 * 1000);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function tableToken(): string {
  return randomBytes(8).toString("hex");
}

interface SeedItem {
  name: string;
  nameAr: string;
  nameFr: string;
  description: string;
  descriptionAr: string;
  descriptionFr: string;
  price: number;
  imageUrl?: string;
  trackStock?: boolean;
  stockCount?: number;
  lowStockAt?: number;
}

interface CategorySpec {
  name: string;
  nameAr: string;
  nameFr: string;
  items: SeedItem[];
}

const IMG = {
  espresso: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/8a5d0db8471c.jpg",
  cappuccino: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/782296dc750a.jpg",
  flatwhite: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/cad170281af5.jpg",
  icedlatte: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/cf70890f57a0.jpg",
  coldbrew: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/03d70550d186.jpg",
  matcha: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/91173517535b.jpg",
  orangejuice: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/f86194bcc6ee.jpg",
  minttea: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/fce81282ca32.jpg",
  smoothie: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/26058dcb7358.jpg",
  croissant: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/5f1c7103fa3e.jpg",
  applepie: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/cae5e3fbbea4.jpg",
  clubsandwich: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/dcf9722e33c6.jpg",
  caesarsalad: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/3655351111ca.jpg",
  panini: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/31bbce5e9c2c.jpg",
  cheesecake: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/4e37b8eb9cf6.jpg",
  brownie: "https://z-cdn.chatglm.cn/image-search-mcp/images-ppt/ba38485244eb.jpg",
};

const CUSTOMERS = [
  "Ada N.", "Tunde A.", "Zainab M.", "Emeka O.", "Fatima B.", "Kofi D.",
  "Aisha S.", "Yusuf I.", "Chidi N.", "Ngozi E.", "Ifeoma K.", "Segun T.",
];

/** The flagship demo café's full trilingual menu. */
const BREWHOUSE_MENU: CategorySpec[] = [
  {
    name: "Coffee",
    nameAr: "قهوة",
    nameFr: "Café",
    items: [
      { name: "Espresso", nameAr: "إسبريسو", nameFr: "Espresso", description: "Double shot of single-origin espresso", descriptionAr: "جرعة مزدوجة من قهوة أحادية المنشأ", descriptionFr: "Double shot d'espresso d'origine unique", price: 16, imageUrl: IMG.espresso },
      { name: "Cappuccino", nameAr: "كابتشينو", nameFr: "Cappuccino", description: "Classic with velvety foam and cocoa dust", descriptionAr: "كلاسيكي برغوة مخملية ورشّة كاكاو", descriptionFr: "Classique, mousse veloutée et cacao", price: 22, imageUrl: IMG.cappuccino },
      { name: "Flat White", nameAr: "فلات وايت", nameFr: "Flat White", description: "Double ristretto under silk microfoam", descriptionAr: "ريستريتو مزدوج تحت رغوة حريرية", descriptionFr: "Double ristretto sous micro-mousse soyeuse", price: 24, imageUrl: IMG.flatwhite },
      { name: "Iced Caramel Latte", nameAr: "لاتيه كراميل مثلج", nameFr: "Latte caramel glacé", description: "Espresso, cold milk, caramel and ice", descriptionAr: "إسبريسو مع حليب بارد وكراميل وثلج", descriptionFr: "Espresso, lait froid, caramel et glace", price: 28, imageUrl: IMG.icedlatte },
      { name: "Cold Brew", nameAr: "كولد برو", nameFr: "Cold Brew", description: "18-hour slow-steeped, served over ice", descriptionAr: "منقوع بارد لمدة 18 ساعة يُقدَّم مع الثلج", descriptionFr: "Infusion à froid 18h, servie sur glace", price: 26, imageUrl: IMG.coldbrew },
      { name: "Iced Matcha Latte", nameAr: "لاتيه ماتشا مثلج", nameFr: "Latte matcha glacé", description: "Ceremonial matcha with cold milk", descriptionAr: "ماتشا يابانية فاخرة مع حليب بارد", descriptionFr: "Matcha cérémoniel au lait froid", price: 30, imageUrl: IMG.matcha },
    ],
  },
  {
    name: "Refreshments",
    nameAr: "مشروبات منعشة",
    nameFr: "Boissons fraîches",
    items: [
      { name: "Fresh Orange Juice", nameAr: "عصير برتقال طازج", nameFr: "Jus d'orange frais", description: "Squeezed to order", descriptionAr: "يُعصر طازجاً عند الطلب", descriptionFr: "Pressé à la commande", price: 20, imageUrl: IMG.orangejuice },
      { name: "Moroccan Mint Tea", nameAr: "أتاي بالنعناع", nameFr: "Thé à la menthe", description: "Traditional sweet Moroccan mint tea", descriptionAr: "أتاي مغربي تقليدي بالنعناع", descriptionFr: "Thé à la menthe marocain sucré", price: 15, imageUrl: IMG.minttea },
      { name: "Berry Smoothie", nameAr: "سموذي التوت", nameFr: "Smoothie aux fruits rouges", description: "Mixed berries, banana and yogurt", descriptionAr: "خليط من التوت والموز والزبادي", descriptionFr: "Fruits rouges, banane et yaourt", price: 26, imageUrl: IMG.smoothie },
    ],
  },
  {
    name: "Bakery",
    nameAr: "مخبوزات",
    nameFr: "Boulangerie",
    items: [
      { name: "Butter Croissant", nameAr: "كرواسان بالزبدة", nameFr: "Croissant au beurre", description: "Baked fresh every morning", descriptionAr: "يُخبز طازجاً كل صباح", descriptionFr: "Cuit frais chaque matin", price: 12, imageUrl: IMG.croissant, trackStock: true, stockCount: 24, lowStockAt: 6 },
      { name: "Apple Pie", nameAr: "فطيرة التفاح", nameFr: "Tarte aux pommes", description: "Warm, with a hint of cinnamon", descriptionAr: "دافئة مع لمسة قرفة", descriptionFr: "Tiède, avec une pointe de cannelle", price: 18, imageUrl: IMG.applepie },
    ],
  },
  {
    name: "From the Kitchen",
    nameAr: "من المطبخ",
    nameFr: "De la cuisine",
    items: [
      { name: "Club Sandwich", nameAr: "كلوب ساندويتش", nameFr: "Club sandwich", description: "Triple-decker with fries", descriptionAr: "طبقات ثلاث مع البطاطس المقلية", descriptionFr: "Triple étage avec frites", price: 42, imageUrl: IMG.clubsandwich },
      { name: "Caesar Salad", nameAr: "سلطة سيزر بالدجاج", nameFr: "Salade César au poulet", description: "Grilled chicken, parmesan, croutons", descriptionAr: "دجاج مشوي وجبن بارميزان وخبز محمّص", descriptionFr: "Poulet grillé, parmesan, croûtons", price: 45, imageUrl: IMG.caesarsalad },
      { name: "Chicken Panini", nameAr: "بانيني الدجاج", nameFr: "Panini au poulet", description: "Grilled with mozzarella", descriptionAr: "مشوي مع جبن الموزاريلا", descriptionFr: "Grillé au mozzarella", price: 38, imageUrl: IMG.panini },
    ],
  },
  {
    name: "Desserts",
    nameAr: "حلويات",
    nameFr: "Desserts",
    items: [
      { name: "Blueberry Cheesecake", nameAr: "تشيز كيك بالتوت الأزرق", nameFr: "Cheesecake aux myrtilles", description: "New York style", descriptionAr: "على الطريقة النيويوركية", descriptionFr: "Style New York", price: 28, imageUrl: IMG.cheesecake, trackStock: true, stockCount: 6, lowStockAt: 5 },
      { name: "Chocolate Brownie", nameAr: "براوني بالشوكولاتة", nameFr: "Brownie au chocolat", description: "Warm, with walnuts", descriptionAr: "دافئ مع الجوز", descriptionFr: "Tiède, aux noix", price: 24, imageUrl: IMG.brownie, trackStock: true, stockCount: 3, lowStockAt: 5 },
    ],
  },
];

/** Simple menu for secondary demo cafés / new registrations (English only). */
const STARTER_MENU: CategorySpec[] = [
  {
    name: "Coffee",
    nameAr: "قهوة",
    nameFr: "Café",
    items: [
      { name: "Espresso", nameAr: "إسبريسو", nameFr: "Espresso", description: "Double shot, single origin", descriptionAr: "جرعة مزدوجة من قهوة أحادية المنشأ", descriptionFr: "Double shot, origine unique", price: 3.0 },
      { name: "Cortado", nameAr: "كورتادو", nameFr: "Cortado", description: "Equal parts espresso and steamed milk", descriptionAr: "أجزاء متساوية من الإسبريسو والحليب المبخر", descriptionFr: "Espresso et lait vapeur à parts égales", price: 3.8 },
      { name: "Cappuccino", nameAr: "كابتشينو", nameFr: "Cappuccino", description: "Classic, dusted with cocoa", descriptionAr: "كلاسيكي مع رشّة كاكاو", descriptionFr: "Classique, saupoudré de cacao", price: 4.2 },
      { name: "Flat White", nameAr: "فلات وايت", nameFr: "Flat White", description: "Velvet microfoam over a double ristretto", descriptionAr: "رغوة مخملية فوق ريستريتو مزدوج", descriptionFr: "Micro-mousse sur double ristretto", price: 4.5 },
      { name: "Cold Brew", nameAr: "كولد برو", nameFr: "Cold Brew", description: "18-hour slow steep, served black", descriptionAr: "منقوع بارد لمدة 18 ساعة", descriptionFr: "Infusion à froid 18h", price: 4.8 },
      { name: "Iced Matcha Latte", nameAr: "لاتيه ماتشا مثلج", nameFr: "Latte matcha glacé", description: "Ceremonial grade matcha", descriptionAr: "ماتشا درجة احتفالية", descriptionFr: "Matcha de grade cérémoniel", price: 5.2 },
      { name: "Butter Croissant", nameAr: "كرواسان بالزبدة", nameFr: "Croissant au beurre", description: "Laminated and baked every morning", descriptionAr: "يُخبز طازجاً كل صباح", descriptionFr: "Feuilleté, cuit chaque matin", price: 3.2 },
      { name: "Banana Bread", nameAr: "كيك الموز", nameFr: "Gâteau à la banane", description: "Warm, with honey butter", descriptionAr: "دافئ مع زبدة العسل", descriptionFr: "Tiède, beurre de miel", price: 3.5 },
    ],
  },
];

interface SeededMenu {
  items: { id: string; name: string; nameAr: string | null; nameFr: string | null; price: number }[];
}

async function seedMenu(tenantId: string, spec: CategorySpec[]): Promise<SeededMenu> {
  const items: SeededMenu["items"] = [];
  for (let c = 0; c < spec.length; c++) {
    const cat = spec[c];
    const createdCat = await db.category.create({
      data: {
        tenantId,
        name: cat.name,
        nameAr: cat.nameAr,
        nameFr: cat.nameFr,
        sortOrder: c,
      },
    });
    for (let i = 0; i < cat.items.length; i++) {
      const it = cat.items[i];
      const created = await db.menuItem.create({
        data: {
          tenantId,
          categoryId: createdCat.id,
          name: it.name,
          nameAr: it.nameAr,
          nameFr: it.nameFr,
          description: it.description,
          descriptionAr: it.descriptionAr,
          descriptionFr: it.descriptionFr,
          price: it.price,
          imageUrl: it.imageUrl ?? null,
          sortOrder: i,
          trackStock: it.trackStock ?? false,
          stockCount: it.stockCount ?? 0,
          lowStockAt: it.lowStockAt ?? 5,
        },
      });
      items.push({ id: created.id, name: created.name, nameAr: created.nameAr, nameFr: created.nameFr, price: created.price });
    }
  }
  return { items };
}

async function seedTables(tenantId: string, count: number, fixedTokens?: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    const t = await db.cafeTable.create({
      data: {
        tenantId,
        number: n,
        seats: n % 3 === 0 ? 4 : 2,
        qrToken: fixedTokens?.[n - 1] ?? tableToken(),
      },
    });
    ids.push(t.id);
  }
  return ids;
}

interface SeededOrderSpec {
  status: string;
  paymentStatus?: "UNPAID" | "PAID";
  paymentMethod?: string | null;
  createdAt: Date;
  tableId?: string | null;
  tableNumber?: number | null;
  customerName?: string;
  withInvoice?: boolean;
  orderType?: "DINE_IN" | "TAKEAWAY";
}

const PAYMENT_METHOD_POOL = ["CASH", "CARD", "MOBILE"];

/** Creates an order (+ invoice) with a fully localized snapshot, exactly like the live app would. */
async function seedOrder(
  tenant: { id: string; name: string; currency: string; taxRate: number; address: string | null; phone: string | null },
  menu: SeededMenu,
  counters: { order: number; invoice: number },
  picks: { index: number; qty: number }[],
  spec: SeededOrderSpec
): Promise<void> {
  const items = picks.map((p) => {
    const it = menu.items[p.index % menu.items.length];
    return { menuItemId: it.id, name: it.name, nameAr: it.nameAr, nameFr: it.nameFr, qty: p.qty, price: it.price, notes: null };
  });
  const subtotal = round2(items.reduce((s, i) => s + i.price * i.qty, 0));
  const taxAmount = round2((subtotal * tenant.taxRate) / 100);
  const total = round2(subtotal + taxAmount);
  const paymentStatus = spec.paymentStatus ?? "PAID";
  const paymentMethod =
    spec.paymentMethod !== undefined
      ? spec.paymentMethod
      : paymentStatus === "PAID"
        ? PAYMENT_METHOD_POOL[Math.floor(Math.random() * PAYMENT_METHOD_POOL.length)]
        : null;
  const tableNumber = spec.tableNumber ?? null;

  const order = await db.order.create({
    data: {
      tenantId: tenant.id,
      tableId: spec.tableId ?? null,
      orderNumber: counters.order++,
      customerName: spec.customerName ?? (tableNumber != null ? `Table ${tableNumber}` : CUSTOMERS[Math.floor(Math.random() * CUSTOMERS.length)]),
      orderType: spec.orderType ?? "DINE_IN",
      status: spec.status,
      paymentStatus,
      paymentMethod,
      paidAt: paymentStatus === "PAID" ? spec.createdAt : null,
      total,
      itemsJson: JSON.stringify(items),
      createdAt: spec.createdAt,
      updatedAt: spec.createdAt,
    },
  });

  if (spec.withInvoice !== false) {
    const content = {
      tenantName: tenant.name,
      tenantAddress: tenant.address,
      tenantPhone: tenant.phone,
      currency: tenant.currency,
      orderNumber: order.orderNumber,
      orderType: spec.orderType ?? "DINE_IN",
      tableNumber,
      tableLabel: null,
      items,
      subtotal,
      taxRate: tenant.taxRate,
      taxAmount,
      total,
      status: paymentStatus,
      createdAt: spec.createdAt.toISOString(),
    };
    await db.invoice.create({
      data: {
        tenantId: tenant.id,
        orderId: order.id,
        number: counters.invoice++,
        subtotal,
        taxRate: tenant.taxRate,
        taxAmount,
        total,
        currency: tenant.currency,
        status: paymentStatus,
        contentJson: JSON.stringify(content),
        createdAt: spec.createdAt,
      },
    });
  }
}

function randomPicks(itemCount: number, max: number): { index: number; qty: number }[] {
  const n = 1 + Math.floor(Math.random() * 3);
  const picks: { index: number; qty: number }[] = [];
  for (let i = 0; i < n; i++) {
    picks.push({ index: Math.floor(Math.random() * itemCount), qty: 1 + Math.floor(Math.random() * 2) });
  }
  return picks;
}

/* ------------------------------ Phase 3: inventory seed ------------------------------ */

interface SeedIngredient {
  name: string;
  nameAr: string;
  nameFr: string;
  unit: "g" | "ml" | "unit";
  unitCost: number;
  stockQty: number;
  lowStockAt: number;
}

/** recipe = menu item name → [ingredient name, qty per serving][] */
type SeedRecipes = Record<string, [string, number][]>;

/** Flagship demo café inventory (MAD unit costs). Orange + Banana intentionally low. */
const BREWHOUSE_INGREDIENTS: SeedIngredient[] = [
  { name: "Espresso Beans", nameAr: "حبوب الإسبريسو", nameFr: "Grains d'espresso", unit: "g", unitCost: 0.15, stockQty: 8500, lowStockAt: 2000 },
  { name: "Milk", nameAr: "الحليب", nameFr: "Lait", unit: "ml", unitCost: 0.02, stockQty: 32000, lowStockAt: 8000 },
  { name: "Caramel Syrup", nameAr: "شراب الكراميل", nameFr: "Sirop de caramel", unit: "ml", unitCost: 0.08, stockQty: 2800, lowStockAt: 800 },
  { name: "Matcha Powder", nameAr: "مسحوق الماتشا", nameFr: "Poudre de matcha", unit: "g", unitCost: 0.6, stockQty: 1400, lowStockAt: 400 },
  { name: "Orange", nameAr: "برتقال", nameFr: "Orange", unit: "unit", unitCost: 1.2, stockQty: 36, lowStockAt: 40 },
  { name: "Mint Tea", nameAr: "شاي أخضر بالنعناع", nameFr: "Thé vert à la menthe", unit: "g", unitCost: 0.1, stockQty: 2200, lowStockAt: 500 },
  { name: "Berry Mix", nameAr: "خليط التوت", nameFr: "Mix de fruits rouges", unit: "g", unitCost: 0.04, stockQty: 4800, lowStockAt: 1500 },
  { name: "Banana", nameAr: "موز", nameFr: "Banane", unit: "unit", unitCost: 1.0, stockQty: 22, lowStockAt: 25 },
  { name: "Yogurt", nameAr: "زبادي", nameFr: "Yaourt", unit: "ml", unitCost: 0.015, stockQty: 9000, lowStockAt: 3000 },
  { name: "Croissant Dough", nameAr: "عجين الكرواسان", nameFr: "Pâte à croissant", unit: "unit", unitCost: 3.5, stockQty: 45, lowStockAt: 12 },
  { name: "Apple Filling", nameAr: "حشوة التفاح", nameFr: "Garniture pomme", unit: "g", unitCost: 0.03, stockQty: 3800, lowStockAt: 1000 },
  { name: "Bread Slice", nameAr: "شريحة خبز", nameFr: "Tranche de pain", unit: "unit", unitCost: 0.8, stockQty: 110, lowStockAt: 30 },
  { name: "Chicken Breast", nameAr: "صدر دجاج", nameFr: "Blanc de poulet", unit: "g", unitCost: 0.09, stockQty: 5800, lowStockAt: 2000 },
  { name: "Parmesan", nameAr: "جبن بارميزان", nameFr: "Parmesan", unit: "g", unitCost: 0.35, stockQty: 1400, lowStockAt: 400 },
  { name: "Lettuce", nameAr: "خس", nameFr: "Laitue", unit: "g", unitCost: 0.02, stockQty: 3600, lowStockAt: 1000 },
  { name: "Mozzarella", nameAr: "جبن موزاريلا", nameFr: "Mozzarella", unit: "g", unitCost: 0.12, stockQty: 2400, lowStockAt: 800 },
  { name: "Cream Cheese", nameAr: "جبن كريمي", nameFr: "Fromage à la crème", unit: "g", unitCost: 0.08, stockQty: 2900, lowStockAt: 800 },
  { name: "Chocolate", nameAr: "شوكولاتة", nameFr: "Chocolat", unit: "g", unitCost: 0.1, stockQty: 2400, lowStockAt: 800 },
  { name: "Walnut", nameAr: "جوز", nameFr: "Noix", unit: "g", unitCost: 0.25, stockQty: 900, lowStockAt: 300 },
  { name: "Sugar", nameAr: "سكر", nameFr: "Sucre", unit: "g", unitCost: 0.008, stockQty: 9500, lowStockAt: 2000 },
];

const BREWHOUSE_RECIPES: SeedRecipes = {
  Espresso: [["Espresso Beans", 18]],
  Cappuccino: [["Espresso Beans", 18], ["Milk", 150]],
  "Flat White": [["Espresso Beans", 18], ["Milk", 160]],
  "Iced Caramel Latte": [["Espresso Beans", 18], ["Milk", 200], ["Caramel Syrup", 25]],
  "Cold Brew": [["Espresso Beans", 30]],
  "Iced Matcha Latte": [["Matcha Powder", 6], ["Milk", 200]],
  "Fresh Orange Juice": [["Orange", 3]],
  "Moroccan Mint Tea": [["Mint Tea", 12], ["Sugar", 15]],
  "Berry Smoothie": [["Berry Mix", 120], ["Banana", 1], ["Yogurt", 150]],
  "Butter Croissant": [["Croissant Dough", 1]],
  "Apple Pie": [["Apple Filling", 150]],
  "Club Sandwich": [["Chicken Breast", 120], ["Bread Slice", 3]],
  "Caesar Salad": [["Chicken Breast", 100], ["Parmesan", 20], ["Lettuce", 120]],
  "Chicken Panini": [["Chicken Breast", 100], ["Mozzarella", 40], ["Bread Slice", 2]],
  "Blueberry Cheesecake": [["Cream Cheese", 90], ["Berry Mix", 30]],
  "Chocolate Brownie": [["Chocolate", 60], ["Walnut", 20]],
};

/** Starter inventory for secondary demo cafés and freshly registered cafés. */
const STARTER_INGREDIENTS: SeedIngredient[] = [
  { name: "Coffee Beans", nameAr: "حبوب القهوة", nameFr: "Grains de café", unit: "g", unitCost: 0.02, stockQty: 6000, lowStockAt: 1500 },
  { name: "Milk", nameAr: "الحليب", nameFr: "Lait", unit: "ml", unitCost: 0.003, stockQty: 20000, lowStockAt: 5000 },
  { name: "Sugar", nameAr: "سكر", nameFr: "Sucre", unit: "g", unitCost: 0.002, stockQty: 8000, lowStockAt: 2000 },
  { name: "Matcha Powder", nameAr: "مسحوق الماتشا", nameFr: "Poudre de matcha", unit: "g", unitCost: 0.08, stockQty: 900, lowStockAt: 250 },
  { name: "Croissant Dough", nameAr: "عجين الكرواسان", nameFr: "Pâte à croissant", unit: "unit", unitCost: 0.6, stockQty: 60, lowStockAt: 15 },
  { name: "Banana", nameAr: "موز", nameFr: "Banane", unit: "unit", unitCost: 0.3, stockQty: 40, lowStockAt: 12 },
];

const STARTER_RECIPES: SeedRecipes = {
  Espresso: [["Coffee Beans", 18]],
  Cortado: [["Coffee Beans", 18], ["Milk", 60]],
  Cappuccino: [["Coffee Beans", 18], ["Milk", 150]],
  "Flat White": [["Coffee Beans", 18], ["Milk", 160]],
  "Cold Brew": [["Coffee Beans", 30]],
  "Iced Matcha Latte": [["Matcha Powder", 6], ["Milk", 200]],
  "Butter Croissant": [["Croissant Dough", 1]],
  "Banana Bread": [["Banana", 1], ["Sugar", 20]],
};

/** Creates ingredients, links recipes to the tenant's menu items, and logs a few movements. */
async function seedInventory(
  tenantId: string,
  actorName: string,
  ingredients: SeedIngredient[],
  recipes: SeedRecipes
): Promise<void> {
  const idByName = new Map<string, string>();
  for (const ing of ingredients) {
    const created = await db.ingredient.create({
      data: {
        tenantId,
        name: ing.name,
        nameAr: ing.nameAr,
        nameFr: ing.nameFr,
        unit: ing.unit,
        unitCost: ing.unitCost,
        stockQty: ing.stockQty,
        lowStockAt: ing.lowStockAt,
      },
    });
    idByName.set(created.name, created.id);
  }

  const menuItems = await db.menuItem.findMany({ where: { tenantId } });
  for (const item of menuItems) {
    const recipe = recipes[item.name];
    if (!recipe) continue;
    for (const [ingName, qty] of recipe) {
      const ingredientId = idByName.get(ingName);
      if (!ingredientId) continue;
      await db.recipeItem.create({ data: { menuItemId: item.id, ingredientId, qty } });
    }
  }

  // A few historical restock movements + two order consumptions for the log.
  const sample = ingredients.slice(0, 4);
  for (let i = 0; i < sample.length; i++) {
    const ingredientId = idByName.get(sample[i].name)!;
    await db.stockMovement.create({
      data: {
        tenantId,
        ingredientId,
        delta: round2(sample[i].stockQty * 0.4),
        reason: "RESTOCK",
        note: "Weekly supplier delivery",
        actorName,
        createdAt: daysAgo(4 + i),
      },
    });
  }
  const consumed = ["Espresso Beans", "Milk"].filter((n) => idByName.has(n));
  for (let i = 0; i < consumed.length; i++) {
    await db.stockMovement.create({
      data: {
        tenantId,
        ingredientId: idByName.get(consumed[i])!,
        delta: consumed[i] === "Espresso Beans" ? -540 : -3600,
        reason: "ORDER",
        note: "Auto-deducted by customer orders",
        actorName: "CafePulse",
        createdAt: daysAgo(1, 3 + i),
      },
    });
  }
}

/**
 * Idempotent Phase 3 upgrade for tenants that pre-date the inventory system:
 * seeds ingredients/recipes when a tenant has none, and backfills payment
 * methods on paid orders created before payment tracking existed.
 */
async function upgradeTenantsForPhase3(): Promise<void> {
  const tenants = await db.tenant.findMany({
    where: { ingredients: { none: {} } },
    include: { users: { where: { role: "OWNER" }, take: 1 } },
  });
  for (const tenant of tenants) {
    const actorName = tenant.users[0]?.name ?? "Owner";
    if (tenant.slug === "brewhouse-coffee-lab") {
      await seedInventory(tenant.id, actorName, BREWHOUSE_INGREDIENTS, BREWHOUSE_RECIPES);
    } else {
      await seedInventory(tenant.id, actorName, STARTER_INGREDIENTS, STARTER_RECIPES);
    }
  }

  const paidOrders = await db.order.findMany({
    where: { paymentStatus: "PAID", paymentMethod: null },
    select: { id: true },
  });
  for (const o of paidOrders) {
    await db.order.update({
      where: { id: o.id },
      data: { paymentMethod: PAYMENT_METHOD_POOL[Math.floor(Math.random() * PAYMENT_METHOD_POOL.length)] },
    });
  }
}

/* ------------------------------ Phase 4: Smart Module seed ------------------------------ */

const COLD_HINTS = ["iced", "cold brew", "juice", "smoothie", "frappe", "soda", "lemonade"];
const HOT_HINTS = ["espresso", "cappuccino", "latte", "tea", "mocha", "flat white", "cortado", "hot chocolate", "americano", "macchiato"];

/** Deterministic weather-sensitivity classification for a menu item name. */
function tempPreferenceFor(name: string): "HOT" | "COLD" | "NEUTRAL" {
  const n = name.toLowerCase();
  if (COLD_HINTS.some((h) => n.includes(h))) return "COLD";
  if (HOT_HINTS.some((h) => n.includes(h))) return "HOT";
  return "NEUTRAL";
}

/** One-time HOT/COLD classification (never overrides a non-neutral value). */
async function applyTempPreferences(tenantId: string): Promise<void> {
  const items = await db.menuItem.findMany({
    where: { tenantId },
    select: { id: true, name: true, tempPreference: true },
  });
  for (const item of items) {
    const pref = tempPreferenceFor(item.name);
    if (item.tempPreference === "NEUTRAL" && pref !== "NEUTRAL") {
      await db.menuItem.update({ where: { id: item.id }, data: { tempPreference: pref } });
    }
  }
}

function dayFromNow(n: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}

/** Seeds the Smart Module for one tenant: temp prefs, weather, events, pricing rules. */
async function seedSmartModule(tenantId: string, flagship: boolean): Promise<void> {
  await applyTempPreferences(tenantId);
  await ensureWeatherCoverage(tenantId, 0, 13);

  // Upcoming calendar events that shift demand (seeded once).
  if ((await db.calendarEvent.count({ where: { tenantId } })) === 0) {
    await db.calendarEvent.createMany({
      data: [
        {
          tenantId,
          date: dayFromNow(2),
          title: flagship ? "Casablanca Marathon" : "Local Marathon",
          impactFactor: 1.4,
          notes: "Street closures and runner traffic",
        },
        {
          tenantId,
          date: dayFromNow(5),
          title: flagship ? "Jazz Festival in the Park" : "Food Festival",
          impactFactor: 1.6,
          notes: "Large evening crowds expected",
        },
      ],
    });
  }

  // Starter dynamic pricing rules (seeded once).
  if ((await db.pricingRule.count({ where: { tenantId } })) === 0) {
    if (flagship) {
      const bakery = await db.category.findFirst({
        where: { tenantId, name: { contains: "Bakery" } },
      });
      await db.pricingRule.create({
        data: {
          tenantId, name: "Morning Rush Premium", trigger: "PEAK_HOURS",
          daysOfWeek: "1,2,3,4,5", startMinute: 480, endMinute: 600,
          scope: "HIGH_MARGIN", marginThreshold: 65, adjustmentPct: 5, minMarginPct: 50,
          priority: 10, isActive: true,
        },
      });
      await db.pricingRule.create({
        data: {
          tenantId, name: "Afternoon Happy Hour", trigger: "LOW_DEMAND",
          daysOfWeek: "0,1,2,3,4,5,6", startMinute: 900, endMinute: 1050,
          scope: "HIGH_MARGIN", marginThreshold: 55, adjustmentPct: -15, minMarginPct: 35,
          priority: 5, isActive: true,
        },
      });
      if (bakery) {
        await db.pricingRule.create({
          data: {
            tenantId, name: "Weekend Bakery Deal", trigger: "SCHEDULE",
            daysOfWeek: "0,6", startMinute: 960, endMinute: 1140,
            scope: "CATEGORY", categoryId: bakery.id, marginThreshold: 50,
            adjustmentPct: -10, minMarginPct: 25, priority: 3, isActive: true,
          },
        });
      }
    } else {
      await db.pricingRule.create({
        data: {
          tenantId, name: "Afternoon Happy Hour", trigger: "LOW_DEMAND",
          daysOfWeek: "0,1,2,3,4,5,6", startMinute: 900, endMinute: 1020,
          scope: "HIGH_MARGIN", marginThreshold: 50, adjustmentPct: -10, minMarginPct: 30,
          priority: 5, isActive: true,
        },
      });
    }
  }
}

/** Backfills a rich ~56-day sales history for the flagship demo café so the
 *  forecasting engine has enough signal for high-confidence predictions. */
async function seedExtendedHistory(tenantId: string): Promise<void> {
  if ((await db.order.count({ where: { tenantId } })) >= 120) return; // already rich

  const tenant = await db.tenant.findUnique({ where: { id: tenantId } });
  if (!tenant) return;
  const [items, tables] = await Promise.all([
    db.menuItem.findMany({ where: { tenantId }, orderBy: { sortOrder: "asc" } }),
    db.cafeTable.findMany({ where: { tenantId } }),
  ]);
  if (!items.length) return;

  const menu: SeededMenu = {
    items: items.map((i) => ({ id: i.id, name: i.name, nameAr: i.nameAr, nameFr: i.nameFr, price: i.price })),
  };
  const tenantCtx = {
    id: tenant.id, name: tenant.name, currency: tenant.currency,
    taxRate: tenant.taxRate, address: tenant.address, phone: tenant.phone,
  };
  const [maxOrder, maxInvoice] = await Promise.all([
    db.order.aggregate({ where: { tenantId }, _max: { orderNumber: true } }),
    db.invoice.aggregate({ where: { tenantId }, _max: { number: true } }),
  ]);
  const counters = {
    order: (maxOrder._max.orderNumber ?? 1000) + 1,
    invoice: (maxInvoice._max.number ?? 0) + 1,
  };

  const HOURS = [8, 9, 10, 12, 13, 14, 16, 17, 18];
  for (let daysBack = 56; daysBack >= 1; daysBack--) {
    const day = new Date(Date.now() - daysBack * 86_400_000);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const ordersToday = weekend ? 5 + Math.floor(Math.random() * 4) : 3 + Math.floor(Math.random() * 3);
    for (let o = 0; o < ordersToday; o++) {
      const createdAt = new Date(day);
      createdAt.setHours(HOURS[Math.floor(Math.random() * HOURS.length)], Math.floor(Math.random() * 60), 0, 0);
      const tableIdx = Math.floor(Math.random() * Math.max(1, tables.length));
      await seedOrder(tenantCtx, menu, counters, randomPicks(menu.items.length, 3), {
        status: "COMPLETED",
        paymentStatus: "PAID",
        createdAt,
        tableId: tables[tableIdx]?.id ?? null,
        tableNumber: tables[tableIdx]?.number ?? null,
        withInvoice: daysBack <= 7,
      });
    }
  }
}

/** Idempotent Phase 4 upgrade for every tenant (fresh AND pre-Phase 4 databases). */
async function upgradeTenantsForPhase4(): Promise<void> {
  const tenants = await db.tenant.findMany({ select: { id: true, slug: true } });
  for (const tenant of tenants) {
    const flagship = tenant.slug === "brewhouse-coffee-lab";
    await seedSmartModule(tenant.id, flagship);
    if (flagship) {
      await seedExtendedHistory(tenant.id);
    }
  }
}

/* ------------------------------ Phase 5: Waste Tracking seed ------------------------------ */

/** Weighted reason pool mirroring a real café's discard mix. */
const WASTE_REASON_POOL: { reason: string; weight: number }[] = [
  { reason: "OVER_PREP", weight: 0.3 },
  { reason: "EXPIRED", weight: 0.14 },
  { reason: "SPILLED", weight: 0.18 },
  { reason: "QUALITY", weight: 0.12 },
  { reason: "PREP_ERROR", weight: 0.1 },
  { reason: "CUSTOMER_RETURN", weight: 0.06 },
  { reason: "OTHER", weight: 0.1 },
];

function pickWasteReason(): string {
  let r = Math.random();
  for (const entry of WASTE_REASON_POOL) {
    r -= entry.weight;
    if (r <= 0) return entry.reason;
  }
  return "OTHER";
}

/** Scale-integrated logs dominate when the item is weighable. */
function pickWasteSource(weighable: boolean): string {
  const r = Math.random();
  if (weighable) return r < 0.55 ? "SCALE" : r < 0.8 ? "POS" : "MANUAL";
  return r < 0.45 ? "POS" : r < 0.75 ? "MANUAL" : "SCALE";
}

function pickWasteShift(): "MORNING" | "AFTERNOON" | "EVENING" {
  const r = Math.random();
  if (r < 0.45) return "MORNING";
  if (r < 0.75) return "AFTERNOON";
  return "EVENING";
}

const SHIFT_HOURS: Record<string, [number, number]> = {
  MORNING: [8, 11],
  AFTERNOON: [12, 16],
  EVENING: [17, 21],
};

/** A stamp `daysBack` days ago inside the given hour range. */
function wasteStamp(daysBack: number, hourRange: [number, number]): Date {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  d.setHours(
    hourRange[0] + Math.floor(Math.random() * (hourRange[1] - hourRange[0] + 1)),
    Math.floor(Math.random() * 60),
    0,
    0
  );
  return d;
}

/**
 * Seeds a realistic waste history for one tenant using the REAL analysis
 * engine: every log carries an accurate per-ingredient loss breakdown and
 * cost, exactly like a live scale/POS capture would produce.
 *
 * Historical import semantics: no StockMovement rows are written (the
 * movements feed stays clean); live logging through the API does deduct
 * stock and write WASTE movements.
 *
 * Over-prep waste is biased toward the top sellers at 16-30% of their sold
 * quantity — enough signal for the prep-adjustment engine to recommend
 * meaningful cuts, without looking absurd.
 */
async function seedWasteHistory(tenantId: string, flagship: boolean): Promise<void> {
  const [staff, index, recentOrders] = await Promise.all([
    db.user.findMany({ where: { tenantId, isActive: true }, select: { name: true } }),
    loadRecipeIndex(tenantId),
    db.order.findMany({
      where: { tenantId, createdAt: { gte: daysAgo(14) }, status: { not: "CANCELLED" } },
      select: { itemsJson: true },
    }),
  ]);
  const withRecipes = index.filter((i) => i.lines.length > 0);
  if (!withRecipes.length) return;

  // Sold quantity per item over the last 14 days (drives realistic ratios).
  const sold = new Map<string, number>();
  for (const order of recentOrders) {
    try {
      const lines = JSON.parse(order.itemsJson) as {
        menuItemId?: string | null;
        name: string;
        qty: number;
      }[];
      for (const line of lines) {
        const item = withRecipes.find((i) =>
          line.menuItemId ? i.menuItemId === line.menuItemId : i.name === line.name
        );
        if (item) sold.set(item.menuItemId, (sold.get(item.menuItemId) ?? 0) + line.qty);
      }
    } catch {
      // skip corrupt snapshots
    }
  }

  const actors = staff.length ? staff.map((s) => s.name) : ["Kitchen"];
  const actor = () => actors[Math.floor(Math.random() * actors.length)];
  const bySold = [...withRecipes].sort(
    (a, b) => (sold.get(b.menuItemId) ?? 0) - (sold.get(a.menuItemId) ?? 0)
  );
  const proneCount = flagship ? 5 : 3;
  const prone = bySold.slice(0, proneCount);
  const others = bySold.slice(proneCount, flagship ? 12 : 8);
  const HISTORY_DAYS = 21;

  const insertItemLog = async (
    item: (typeof withRecipes)[number],
    servings: number,
    reason: string,
    createdAt: Date
  ): Promise<void> => {
    const weighable = !!item.servingWeightGrams;
    const source = pickWasteSource(weighable);
    const useScale = source === "SCALE" && weighable;
    const weight =
      useScale && item.servingWeightGrams
        ? round2(servings * item.servingWeightGrams * (0.92 + Math.random() * 0.16))
        : null;
    const analysis = analyzeMenuWaste(
      item,
      weight != null ? { weightGrams: weight } : { servings }
    );
    await db.wasteLog.create({
      data: {
        tenantId,
        kind: "MENU_ITEM",
        menuItemId: item.menuItemId,
        itemName: item.name,
        source,
        reason,
        shift: pickWasteShift(),
        weightGrams: weight,
        servings: analysis.servings,
        method: analysis.method,
        ingredientLossJson: JSON.stringify(analysis.lines),
        estimatedCost: analysis.estimatedCost,
        actorName: actor(),
        createdAt,
      },
    });
  };

  // 1. Over-prep waste concentrated on the top sellers (prep-engine signal).
  //     Logs land INSIDE the 14-day prep-analysis window (not the 21-day
  //     history span) at 28-45% of sold quantity — the classic over-prepping
  //     pattern the engine is built to catch.
  for (const item of prone) {
    const soldQty = sold.get(item.menuItemId) ?? (flagship ? 24 : 10);
    const overPrepTotal = Math.max(3, Math.round(soldQty * (0.28 + Math.random() * 0.17)));
    let remaining = overPrepTotal;
    const logCount = Math.max(2, Math.min(8, Math.round(overPrepTotal / 2)));
    for (let i = 0; i < logCount && remaining > 0; i++) {
      const servings = Math.min(remaining, 1 + Math.floor(Math.random() * 3));
      remaining -= servings;
      const reason =
        Math.random() < 0.75 ? (Math.random() < 0.7 ? "OVER_PREP" : "EXPIRED") : pickWasteReason();
      await insertItemLog(
        item,
        servings,
        reason,
        wasteStamp(Math.floor(Math.random() * 14), SHIFT_HOURS.MORNING)
      );
    }
  }

  // 2. Background mix on the rest of the menu.
  for (const item of others) {
    const logs = Math.random() < 0.75 ? 1 + Math.floor(Math.random() * 2) : 0;
    for (let i = 0; i < logs; i++) {
      const shift = pickWasteShift();
      await insertItemLog(
        item,
        1 + Math.floor(Math.random() * 2),
        pickWasteReason(),
        wasteStamp(Math.floor(Math.random() * HISTORY_DAYS), SHIFT_HOURS[shift])
      );
    }
  }

  // 3. Daily background noise so the analytics trend has no empty days.
  const noiseDays = flagship ? 14 : 8;
  for (let daysBack = 0; daysBack < noiseDays; daysBack++) {
    if (Math.random() < 0.4) continue;
    const item = withRecipes[Math.floor(Math.random() * withRecipes.length)];
    const shift = pickWasteShift();
    await insertItemLog(
      item,
      1 + Math.floor(Math.random() * 2),
      pickWasteReason(),
      wasteStamp(daysBack, SHIFT_HOURS[shift])
    );
  }

  // 4. Raw ingredient waste (expired milk, over-ripe fruit...).
  const ingredients = await db.ingredient.findMany({
    where: { tenantId },
    orderBy: { stockQty: "desc" },
    take: 4,
  });
  const ingredientLogs = Math.min(ingredients.length, 2 + Math.floor(Math.random() * 3));
  for (let i = 0; i < ingredientLogs; i++) {
    const ingredient = ingredients[i];
    const qty =
      ingredient.unit === "unit"
        ? 1 + Math.floor(Math.random() * 4)
        : round2(200 + Math.random() * 1200);
    const analysis = analyzeIngredientWaste(ingredient, qty);
    await db.wasteLog.create({
      data: {
        tenantId,
        kind: "INGREDIENT",
        itemName: ingredient.name,
        ingredientId: ingredient.id,
        ingredientName: ingredient.name,
        source: "MANUAL",
        reason: Math.random() < 0.7 ? "EXPIRED" : "QUALITY",
        shift: pickWasteShift(),
        weightGrams: ingredient.unit === "g" || ingredient.unit === "ml" ? round2(qty) : null,
        servings: round2(qty),
        method: ingredient.unit === "g" || ingredient.unit === "ml" ? "WEIGHT" : "SERVINGS",
        ingredientLossJson: JSON.stringify(analysis.lines),
        estimatedCost: analysis.estimatedCost,
        actorName: actor(),
        createdAt: wasteStamp(Math.floor(Math.random() * 10), SHIFT_HOURS.MORNING),
      },
    });
  }

  // 5. A couple of very recent logs so the "today" KPI is alive on first load.
  const todayItems = [prone[0], others[0] ?? prone[0]].filter(Boolean);
  for (const item of todayItems) {
    await insertItemLog(item, 1 + Math.floor(Math.random() * 2), pickWasteReason(), minutesAgo(20 + Math.floor(Math.random() * 90)));
  }
}

/** Idempotent Phase 5 upgrade: seeds waste history for every tenant that has
 * recipes but no waste logs yet (fresh AND pre-Phase 5 databases). */
async function upgradeTenantsForPhase5(): Promise<void> {
  // `wasteHistorySeeded` is a permanent, once-only marker: demo waste history
  // is seeded exactly once per tenant — a workspace reset (Task 48) sets the
  // flag too, so wiped data can never silently reappear on the next boot.
  const tenants = await db.tenant.findMany({
    where: { wasteHistorySeeded: false },
    select: { id: true, slug: true },
  });
  for (const tenant of tenants) {
    const [wasteCount, recipeCount] = await Promise.all([
      db.wasteLog.count({ where: { tenantId: tenant.id } }),
      db.recipeItem.count({ where: { menuItem: { tenantId: tenant.id } } }),
    ]);
    if (wasteCount > 0) {
      // Real waste already exists — never seed demo history on top of it.
      await db.tenant.update({ where: { id: tenant.id }, data: { wasteHistorySeeded: true } });
      continue;
    }
    if (recipeCount === 0) continue; // decision deferred until recipes exist
    await seedWasteHistory(tenant.id, tenant.slug === "brewhouse-coffee-lab");
    await db.tenant.update({ where: { id: tenant.id }, data: { wasteHistorySeeded: true } });
  }
}

/* ------------------------------ Phase 8: loyalty seed ------------------------------ */

/** Starter rewards catalog spec — created for every tenant (trilingual). */
function starterRewardSpecs() {
  return [
    {
      name: "5 off your order",
      nameAr: "خصم 5 على طلبك",
      nameFr: "5 de remise sur votre commande",
      description: "Flat amount off your whole order",
      descriptionAr: "خصم مبلغ ثابت على كامل طلبك",
      descriptionFr: "Remise fixe sur toute votre commande",
      type: "AMOUNT_OFF",
      value: 5,
      pointsCost: 80,
      minSubtotal: 20,
    },
    {
      name: "10% off your order",
      nameAr: "خصم 10% على طلبك",
      nameFr: "10% de remise sur votre commande",
      description: "A tenth off, capped at 25",
      descriptionAr: "خصم عُشر القيمة بحد أقصى 25",
      descriptionFr: "Un dixième de remise, plafonnée à 25",
      type: "PERCENT_DISCOUNT",
      value: 10,
      maxDiscountAmount: 25,
      pointsCost: 150,
      minSubtotal: 0,
    },
    {
      name: "15% off your order",
      nameAr: "خصم 15% على طلبك",
      nameFr: "15% de remise sur votre commande",
      description: "For regulars — a sixth off, capped at 40",
      descriptionAr: "للزوار الدائمين — سُدس القيمة بحد أقصى 40",
      descriptionFr: "Pour les habitués — un sixième de remise, plafonnée à 40",
      type: "PERCENT_DISCOUNT",
      value: 15,
      maxDiscountAmount: 40,
      pointsCost: 300,
      minSubtotal: 50,
    },
  ];
}

/** Demo members + ledger history for the flagship demo café (exact tiers). */
async function seedDemoLoyaltyMembers(tenantId: string): Promise<void> {
  const pinHash = await hashPassword("1234");

  // Ledger-invariant construction: balance == SUM(ledger points).
  const demoMembers: {
    name: string;
    email: string;
    accruals: number[];
    redemption?: { rewardName: string; points: number; discount: number };
    joinedDaysAgo: number;
  }[] = [
    {
      name: "Ada N.",
      email: "ada.member@brewhouse.demo",
      accruals: [120, 95, 140, 80, 160, 255],
      redemption: { rewardName: "10% off your order", points: 530, discount: 12.4 },
      joinedDaysAgo: 22,
    },
    {
      name: "Tunde A.",
      email: "tunde.member@brewhouse.demo",
      accruals: [180, 120],
      redemption: { rewardName: "5 off your order", points: 255, discount: 5 },
      joinedDaysAgo: 14,
    },
    {
      name: "Zainab M.",
      email: "zainab.member@brewhouse.demo",
      accruals: [120],
      joinedDaysAgo: 6,
    },
  ];

  for (const spec of demoMembers) {
    const lifetime = spec.accruals.reduce((s, n) => s + n, 0);
    const spent = spec.redemption?.points ?? 0;
    const balance = lifetime - spent;

    const member = await db.user.create({
      data: {
        name: spec.name,
        email: spec.email,
        role: "CUSTOMER",
        tenantId,
        passwordHash: pinHash,
        loyaltyPoints: balance,
        loyaltyLifetimePoints: lifetime,
        visitCount: spec.accruals.length,
        createdAt: daysAgo(spec.joinedDaysAgo),
      },
    });

    // Accrual ledger rows (oldest first) — one per settled visit.
    for (let i = 0; i < spec.accruals.length; i++) {
      await db.loyaltyTransaction.create({
        data: {
          tenantId,
          userId: member.id,
          kind: "ACCRUAL",
          points: spec.accruals[i],
          note: `Bill settled · Table ${1 + (i % 8)} · ${PAYMENT_METHOD_POOL[i % PAYMENT_METHOD_POOL.length].toLowerCase()}`,
          createdAt: daysAgo(spec.joinedDaysAgo - i - 0.5),
        },
      });
    }

    // One redemption (the newest ledger entry).
    if (spec.redemption) {
      await db.loyaltyTransaction.create({
        data: {
          tenantId,
          userId: member.id,
          kind: "REDEMPTION",
          points: -spec.redemption.points,
          rewardName: spec.redemption.rewardName,
          discountAmount: spec.redemption.discount,
          note: `Redeemed on order · Table ${2}`,
          createdAt: daysAgo(1),
        },
      });
    }
  }
}

/**
 * Seeds the tenant's loyalty program: the trilingual starter rewards catalog
 * (always) plus, for the flagship demo café, three demo members with a
 * reconcilable ledger history. Idempotent per tenant via `loyaltySeeded`.
 */
async function seedLoyaltyProgram(tenantId: string, flagship: boolean): Promise<void> {
  // FREE_ITEM reward: the tenant's cheapest menu item (a classic espresso).
  const cheapest = await db.menuItem.findFirst({
    where: { tenantId },
    orderBy: [{ price: "asc" }, { name: "asc" }],
  });

  const specs = starterRewardSpecs();
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    await db.reward.create({
      data: {
        tenantId,
        name: spec.name,
        nameAr: spec.nameAr,
        nameFr: spec.nameFr,
        description: spec.description,
        descriptionAr: spec.descriptionAr,
        descriptionFr: spec.descriptionFr,
        type: spec.type,
        value: spec.value,
        maxDiscountAmount: spec.type === "PERCENT_DISCOUNT" ? 25 + i * 10 : null,
        pointsCost: spec.pointsCost,
        minSubtotal: spec.minSubtotal,
        isActive: true,
      },
    });
  }

  if (cheapest) {
    await db.reward.create({
      data: {
        tenantId,
        name: `Free ${cheapest.name}`,
        nameAr: `${cheapest.nameAr ?? cheapest.name} مجانًا`,
        nameFr: `${cheapest.nameFr ?? cheapest.name} offert`,
        description: `Your favorite ${cheapest.name.toLowerCase()}, on the house`,
        descriptionAr: `${cheapest.nameAr ?? cheapest.name} المفضل لديك، على حسابنا`,
        descriptionFr: `Votre ${cheapest.nameFr ?? cheapest.name} préféré, offert`,
        type: "FREE_ITEM",
        value: 0,
        menuItemId: cheapest.id,
        pointsCost: 200,
        minSubtotal: 15,
        isActive: true,
      },
    });
  }

  if (flagship) {
    await seedDemoLoyaltyMembers(tenantId);
  }

  await db.tenant.update({ where: { id: tenantId }, data: { loyaltySeeded: true } });
}

/** Phase 8 boot-time upgrade: seeds the loyalty program once per tenant. */
async function upgradeTenantsForLoyalty(): Promise<void> {
  // `loyaltySeeded` is a permanent, once-only marker: a workspace reset sets
  // the flag too, so wiped members never silently reappear on the next boot.
  const tenants = await db.tenant.findMany({
    where: { loyaltySeeded: false },
    select: { id: true, slug: true },
  });
  for (const tenant of tenants) {
    const menuCount = await db.menuItem.count({ where: { tenantId: tenant.id } });
    if (menuCount === 0) continue; // decision deferred until the menu exists
    await seedLoyaltyProgram(tenant.id, tenant.slug === "brewhouse-coffee-lab");
  }
}

/** Menu + tables + starter orders + starter inventory for a freshly registered café. */
export async function seedTenantStarterData(tenantId: string): Promise<void> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    include: { users: { where: { role: "OWNER" }, take: 1 } },
  });
  if (!tenant) return;
  const menu = await seedMenu(tenantId, STARTER_MENU);
  // Seed the 4 starter tables only when the workspace has none yet — makes the
  // seed idempotent for "Reload demo data" resets (existing tables, and the
  // QR codes printed on them, keep working).
  if ((await db.cafeTable.count({ where: { tenantId } })) === 0) {
    await seedTables(tenantId, 4);
  }
  const counters = { order: 1001, invoice: 1 };
  for (let i = 0; i < 12; i++) {
    const createdAt = daysAgo(Math.floor(Math.random() * 7));
    await seedOrder(
      { id: tenant.id, name: tenant.name, currency: tenant.currency, taxRate: tenant.taxRate, address: tenant.address, phone: tenant.phone },
      menu,
      counters,
      randomPicks(menu.items.length, 3),
      { status: "COMPLETED", paymentStatus: "PAID", createdAt, withInvoice: i < 5 }
    );
  }
  await seedInventory(tenantId, tenant.users[0]?.name ?? "Owner", STARTER_INGREDIENTS, STARTER_RECIPES);
  // Phase 4 — Smart Module starters: weather sensitivity, weather coverage,
  // and one starter dynamic pricing rule.
  await seedSmartModule(tenantId, false);
  // Phase 8 — loyalty starter rewards catalog (members join via the QR menu).
  if (!(await db.tenant.findUnique({ where: { id: tenantId }, select: { loyaltySeeded: true } }))?.loyaltySeeded) {
    await seedLoyaltyProgram(tenantId, false);
  }
}

/* ------------------------------ demo tenants ------------------------------ */

async function seedDemoTenants(): Promise<void> {
  const demoPasswordHash = await hashPassword(DEMO_OWNER_PASSWORD);

  /* ---- 1. Flagship demo café: full Phase 2 showcase ---- */
  const brewhouse = await db.tenant.create({
    data: {
      name: "Brewhouse Coffee Lab",
      slug: "brewhouse-coffee-lab",
      status: "ACTIVE",
      plan: "PRO",
      currency: "MAD",
      taxRate: 10,
      address: "12 Boulevard Al Massira, Casablanca",
      phone: "+212 5 22 48 90 12",
      createdAt: daysAgo(26),
    },
  });

  await db.user.create({
    data: { name: "Maya Okafor", email: "maya@brewhouse.demo", role: "OWNER", tenantId: brewhouse.id, passwordHash: demoPasswordHash, createdAt: daysAgo(26) },
  });
  await db.user.create({
    data: { name: "Chinedu O.", email: "manager@brewhouse-coffee-lab.demo", role: "MANAGER", tenantId: brewhouse.id, passwordHash: demoPasswordHash, createdAt: daysAgo(24) },
  });
  await db.user.create({
    data: { name: "Karim (Kitchen)", email: "kitchen@brewhouse-coffee-lab.demo", role: "STAFF", tenantId: brewhouse.id, passwordHash: demoPasswordHash, createdAt: daysAgo(23) },
  });
  await db.user.create({
    data: { name: "Blessing A.", email: "barista@brewhouse-coffee-lab.demo", role: "STAFF", tenantId: brewhouse.id, passwordHash: demoPasswordHash, createdAt: daysAgo(22) },
  });

  const menu = await seedMenu(brewhouse.id, BREWHOUSE_MENU);
  // Fixed, human-readable QR tokens so the landing page can deep-link to a live demo table.
  const tableIds = await seedTables(brewhouse.id, 8, ["brewhouse-t1", "brewhouse-t2", "brewhouse-t3", "brewhouse-t4", "brewhouse-t5", "brewhouse-t6", "brewhouse-t7", "brewhouse-t8"]);

  const counters = { order: 1001, invoice: 1 };
  const tenantCtx = { id: brewhouse.id, name: brewhouse.name, currency: brewhouse.currency, taxRate: brewhouse.taxRate, address: brewhouse.address, phone: brewhouse.phone };

  // Historical completed + paid orders across the last 7 days (invoices for the recent ones).
  for (let i = 0; i < 24; i++) {
    const daysBack = Math.floor(Math.random() * 7);
    const createdAt = daysAgo(daysBack, Math.floor(Math.random() * 10));
    const tableIdx = Math.floor(Math.random() * 8);
    await seedOrder(tenantCtx, menu, counters, randomPicks(menu.items.length, 3), {
      status: "COMPLETED",
      paymentStatus: "PAID",
      createdAt,
      tableId: tableIds[tableIdx],
      tableNumber: tableIdx + 1,
      withInvoice: i < 12,
    });
  }

  // Live orders on the KDS right now (with unpaid invoices).
  await seedOrder(tenantCtx, menu, counters, [{ index: 1, qty: 2 }, { index: 9, qty: 1 }], {
    status: "PENDING",
    paymentStatus: "UNPAID",
    createdAt: minutesAgo(4),
    tableId: tableIds[2],
    tableNumber: 3,
  });
  await seedOrder(tenantCtx, menu, counters, [{ index: 11, qty: 1 }, { index: 6, qty: 1 }, { index: 7, qty: 2 }], {
    status: "PREPARING",
    paymentStatus: "UNPAID",
    createdAt: minutesAgo(9),
    tableId: tableIds[4],
    tableNumber: 5,
  });
  await seedOrder(tenantCtx, menu, counters, [{ index: 0, qty: 1 }, { index: 14, qty: 1 }], {
    status: "READY",
    paymentStatus: "UNPAID",
    createdAt: minutesAgo(17),
    tableId: tableIds[6],
    tableNumber: 7,
  });

  /* ---- 2. Secondary demo café (trial) ---- */
  const rusty = await db.tenant.create({
    data: {
      name: "The Rusty Kettle",
      slug: "the-rusty-kettle",
      status: "TRIAL",
      plan: "FREE",
      currency: "USD",
      taxRate: 8,
      address: "4 Ember Lane, Lagos",
      phone: "+234 1 280 4455",
      createdAt: daysAgo(12),
    },
  });
  await db.user.create({
    data: { name: "Tobi Ade", email: "tobi@rustykettle.demo", role: "OWNER", tenantId: rusty.id, passwordHash: demoPasswordHash, createdAt: daysAgo(12) },
  });
  await db.user.create({
    data: { name: "Amara (Kitchen)", email: "kitchen@the-rusty-kettle.demo", role: "STAFF", tenantId: rusty.id, passwordHash: demoPasswordHash, createdAt: daysAgo(11) },
  });
  const rustyMenu = await seedMenu(rusty.id, STARTER_MENU);
  const rustyTables = await seedTables(rusty.id, 4);
  const rustyCounters = { order: 1001, invoice: 1 };
  const rustyCtx = { id: rusty.id, name: rusty.name, currency: rusty.currency, taxRate: rusty.taxRate, address: rusty.address, phone: rusty.phone };
  for (let i = 0; i < 12; i++) {
    await seedOrder(rustyCtx, rustyMenu, rustyCounters, randomPicks(rustyMenu.items.length, 3), {
      status: "COMPLETED",
      paymentStatus: "PAID",
      createdAt: daysAgo(Math.floor(Math.random() * 7)),
      tableId: rustyTables[Math.floor(Math.random() * 4)],
      tableNumber: 1 + Math.floor(Math.random() * 4),
      withInvoice: i < 4,
    });
  }
  await seedOrder(rustyCtx, rustyMenu, rustyCounters, [{ index: 2, qty: 1 }, { index: 6, qty: 2 }], {
    status: "PREPARING",
    paymentStatus: "UNPAID",
    createdAt: minutesAgo(6),
    tableId: rustyTables[1],
    tableNumber: 2,
  });

  /* ---- 3. Suspended demo café ---- */
  const aroma = await db.tenant.create({
    data: {
      name: "Aroma & Co.",
      slug: "aroma-and-co",
      status: "SUSPENDED",
      plan: "ENTERPRISE",
      currency: "EUR",
      taxRate: 5.5,
      createdAt: daysAgo(5),
    },
  });
  await db.user.create({
    data: { name: "Kemi Balogun", email: "kemi@aroma.demo", role: "OWNER", tenantId: aroma.id, passwordHash: demoPasswordHash, createdAt: daysAgo(5) },
  });
  const aromaMenu = await seedMenu(aroma.id, STARTER_MENU);
  const aromaTables = await seedTables(aroma.id, 2);
  const aromaCounters = { order: 1001, invoice: 1 };
  for (let i = 0; i < 6; i++) {
    await seedOrder(
      { id: aroma.id, name: aroma.name, currency: aroma.currency, taxRate: aroma.taxRate, address: aroma.address, phone: aroma.phone },
      aromaMenu,
      aromaCounters,
      randomPicks(aromaMenu.items.length, 2),
      { status: "COMPLETED", paymentStatus: "PAID", createdAt: daysAgo(Math.floor(Math.random() * 5)), tableId: aromaTables[i % 2], tableNumber: (i % 2) + 1, withInvoice: i < 2 }
    );
  }
}
