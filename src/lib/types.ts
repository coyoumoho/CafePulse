// CafePulse shared domain types (used by both API routes and client components)

export type UserRole = "SUPER_ADMIN" | "OWNER" | "MANAGER" | "STAFF" | "CUSTOMER";
// #54 — PENDING_VERIFICATION: every new self-serve registration lands in
// this status. The workspace stays locked (tenant APIs + dashboard) until the
// Super Admin explicitly clears it via the Admin Portal's one-click
// "Activate Workspace" action (which starts the 14-day trial window).
export type TenantStatus = "PENDING_VERIFICATION" | "TRIAL" | "ACTIVE" | "SUSPENDED";
export type Plan = "FREE" | "PRO" | "ENTERPRISE";
export type OrderStatus = "PENDING" | "PREPARING" | "READY" | "COMPLETED" | "CANCELLED";
export type OrderType = "DINE_IN" | "TAKEAWAY";
export type PaymentStatus = "UNPAID" | "PAID";
export type Lang = "ar" | "en" | "fr";

export const TENANT_STATUSES: TenantStatus[] = ["PENDING_VERIFICATION", "TRIAL", "ACTIVE", "SUSPENDED"];
export const PLANS: Plan[] = ["FREE", "PRO", "ENTERPRISE"];
export const ORDER_STATUSES: OrderStatus[] = ["PENDING", "PREPARING", "READY", "COMPLETED", "CANCELLED"];
export const KITCHEN_STATUSES: OrderStatus[] = ["PENDING", "PREPARING", "READY"];
export const LANGS: Lang[] = ["ar", "en", "fr"];

export const CURRENCIES = ["USD", "EUR", "MAD", "SAR", "AED", "GBP", "EGP", "TND", "DZD"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

/* ------------------------------ Phase 3 domain ------------------------------ */

export const PAYMENT_METHODS = ["CASH", "CARD", "MOBILE"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const INGREDIENT_UNITS = ["g", "ml", "unit"] as const;
export type IngredientUnit = (typeof INGREDIENT_UNITS)[number];

export const MOVEMENT_REASONS = ["RESTOCK", "ORDER", "ADJUSTMENT", "WASTE"] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  tenantId: string | null;
}

export interface TenantInfo {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  plan: Plan;
  createdAt: string;
}

export interface AuthResponse {
  user: AuthUser;
  tenant: TenantInfo | null;
}

export interface RegisterPayload {
  cafeName: string;
  name: string;
  email: string;
  password: string;
}

/* ------------------------------ menu & inventory ------------------------------ */

export interface CategoryDTO {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  sortOrder: number;
  itemCount: number;
}

export interface MenuItemDTO {
  id: string;
  name: string; // English (fallback)
  nameAr: string | null;
  nameFr: string | null;
  description: string | null;
  descriptionAr: string | null;
  descriptionFr: string | null;
  categoryId: string | null;
  categoryName: string | null;
  price: number;
  imageUrl: string | null;
  available: boolean;
  trackStock: boolean;
  stockCount: number;
  lowStockAt: number;
  createdAt: string;
}

/* ------------------------------ orders & tables ------------------------------ */

export interface OrderItemSnapshot {
  menuItemId?: string | null; // present on snapshots taken since Phase 3
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  qty: number;
  price: number;
  notes: string | null;
  // Phase 4 dynamic pricing capture (optional — legacy snapshots lack them):
  basePrice?: number; // pre-adjustment menu price
  adjustmentPct?: number; // signed % applied by the rule
  ruleName?: string; // the rule that produced the adjustment
}

export interface OrderDTO {
  id: string;
  orderNumber: number;
  customerName: string;
  status: OrderStatus;
  orderType: OrderType;
  paymentStatus: PaymentStatus;
  paymentMethod: string | null;
  total: number;
  items: OrderItemSnapshot[];
  notes: string | null;
  createdAt: string;
  tableId: string | null;
  tableNumber: number | null;
  tableLabel: string | null;
  invoiceId: string | null;
  invoiceNumber: number | null;
  /** Phase 7 — who entered the order: "CUSTOMER" (QR self-order), "STAFF"
   *  (waiter-assisted) or null on legacy rows. */
  createdBy: "CUSTOMER" | "STAFF" | null;
  /** Staff display-name snapshot when createdBy === "STAFF". */
  createdByName: string | null;
}

export interface TableDTO {
  id: string;
  number: number;
  label: string | null;
  seats: number;
  qrToken: string;
  isActive: boolean;
  qrDataUrl: string; // PNG data-URL (client re-mints it from window.location.origin — see lib/qr-client.ts)
  menuUrl: string; // absolute customer menu URL encoded in the QR (`<origin>/menu?cafe=<slug>&table=<N>`)
  /** Live bill status (unpaid orders + shared cart) — computed per request. */
  bill: TableBillSummary;
}

/* ------------------------------ table sessions & shared cart ------------------------------ */

/** One line of the table's DB-persisted shared cart (live price included). */
export interface PublicCartLine {
  /** Cart line id (used for PATCH/DELETE mutations). */
  id: string;
  menuItemId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  imageUrl: string | null;
  /** EFFECTIVE unit price right now (dynamic pricing applied). */
  price: number;
  qty: number;
  notes: string | null;
  stockLeft: number | null;
  /** False when the item went unavailable after it was added to the cart. */
  available: boolean;
}

/** Session payload returned by every /api/public/session call. */
export interface PublicSessionResponse {
  /** The table's OPEN sitting — null until the first cart item / order. */
  session: {
    id: string;
    openedAt: string;
    /** Phase 8 — checked-in loyalty member earning this sitting's points. */
    loyaltyMember: { id: string; name: string; tier: string } | null;
  } | null;
  cart: PublicCartLine[];
  /** All non-cancelled orders of this sitting, newest first. */
  orders: OrderDTO[];
}

/** Live per-table bill summary embedded in TableDTO. */
export interface TableBillSummary {
  sessionId: string | null;
  openedAt: string | null;
  /** Unpaid, non-cancelled orders currently on the bill. */
  orderCount: number;
  /** Computed total due (live tax rate), tax inclusive. */
  totalDue: number;
  /** Total item quantity currently sitting in the shared cart. */
  cartQty: number;
}

/** One order inside a live table bill (itemized, computed from DB rows). */
export interface BillOrderDTO {
  id: string;
  orderNumber: number;
  createdAt: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  items: OrderItemSnapshot[];
  subtotal: number;
  total: number;
  /** Phase 8 — loyalty reward redemption captured on this order. */
  loyaltyDiscount: number;
  loyaltyRewardName: string | null;
}

/** Real-time itemized table bill (GET /api/tenant/tables/[id]/bill). */
export interface TableBillDTO {
  table: { id: string; number: number; label: string | null };
  session: { id: string; openedAt: string } | null;
  /** Shared cart lines — not sent to the kitchen yet. */
  cart: PublicCartLine[];
  /** Unpaid, non-cancelled orders of this table sitting. */
  orders: BillOrderDTO[];
  currency: string;
  taxRate: number;
  totals: {
    /** Itemized subtotal BEFORE loyalty discounts (sum of item lines). */
    itemsSubtotal: number;
    /** Sum of loyalty reward discounts across the bill's orders. */
    discount: number;
    /** Taxable subtotal: itemsSubtotal − discount. */
    subtotal: number;
    taxAmount: number;
    total: number;
    itemCount: number;
  };
  /** Phase 8 — the loyalty member checked in at this table (accrues at settle). */
  loyaltyMember: { id: string; name: string; tier: string } | null;
  /** #55 — the tip recorded on this sitting (present on settlement print payloads). */
  tip?: { amount: number; waiterName: string } | null;
  generatedAt: string;
}

/** Response of POST /api/tenant/tables/[id]/settle — what was settled. */
export interface SettleTableResult {
  table: { id: string; number: number; label: string | null };
  settledOrders: number;
  paymentMethod: string;
  closedAt: string;
  /** Phase 8 — points accrued at settlement (when a member was checked in). */
  loyaltyAccrual: { memberName: string; points: number; tier: string } | null;
  /** #55 — tip recorded at settlement and attributed to its waiter. */
  tip: { waiterId: string; waiterName: string; amount: number } | null;
  /** The bill exactly as it was settled (for the PAID receipt print). */
  bill: TableBillDTO & { paymentMethod: string };
}

/* ------------------------------ waiter tips (#55) ------------------------------ */

/** Active staff member pickable as a tip recipient at settlement. */
export interface TipWaiterPick {
  id: string;
  name: string;
  role: UserRole;
}

/** One row of the per-waiter tips summary. */
export interface TipSummaryRow {
  userId: string;
  name: string;
  /** Tips recorded since the start of today. */
  today: number;
  /** Tips recorded over the last 7 days. */
  week: number;
  /** Tipped sittings over the last 7 days. */
  sittings: number;
}

/** Response of GET /api/tenant/tips — waiter picks + per-waiter tip totals. */
export interface TipsSummaryResponse {
  waiters: TipWaiterPick[];
  tips: TipSummaryRow[];
}

/* ------------------------------ invoices ------------------------------ */

/** Immutable receipt snapshot stored on the invoice row (contentJson). */
export interface ReceiptContent {
  tenantName: string;
  tenantAddress: string | null;
  tenantPhone: string | null;
  currency: string;
  orderNumber: number;
  orderType: OrderType;
  tableNumber: number | null;
  tableLabel: string | null;
  items: OrderItemSnapshot[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  status: PaymentStatus;
  createdAt: string;
  /** Phase 8 — loyalty reward redemption captured on this order (optional —
   *  present on receipts issued since Phase 8 when a reward was redeemed). */
  loyaltyDiscount?: number;
  loyaltyRewardName?: string | null;
}

export interface InvoiceDTO {
  id: string;
  number: number;
  orderId: string;
  orderNumber: number;
  tableNumber: number | null;
  status: PaymentStatus;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  currency: string;
  printedAt: string | null;
  createdAt: string;
}

export interface InvoiceDetailDTO extends InvoiceDTO {
  content: ReceiptContent;
}

/* ------------------------------ public (customer) ------------------------------ */

export interface PublicMenuItem {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  description: string | null;
  descriptionAr: string | null;
  descriptionFr: string | null;
  price: number; // EFFECTIVE price (dynamic pricing applied — Phase 4)
  imageUrl: string | null;
  available: boolean;
  stockLeft: number | null; // when trackStock is on, remaining units (0 => sold out)
  basePrice?: number; // pre-adjustment price (present only when a rule applies)
  discountPct?: number; // positive number = % off (present only when discounted)
}

export interface PublicCategory {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  items: PublicMenuItem[];
}

export interface PublicMenuResponse {
  tenant: {
    name: string;
    /** Tenant slug — the loyalty wallet + public APIs key off it (Phase 8). */
    slug: string;
    currency: string;
    taxRate: number;
    address: string | null;
    phone: string | null;
    /** Loyalty Integration — points per 1 currency unit of a settled bill, so
     *  the QR menu can tease exactly how many points this order will earn. */
    loyaltyPointsPerUnit: number;
  };
  table: {
    id: string;
    number: number;
    label: string | null;
    seats: number;
  };
  categories: PublicCategory[];
}

export interface PlaceOrderPayload {
  /**
   * Deterministic table reference (new QR codes encode `/menu?cafe=<slug>&table=N`):
   * `cafe` = tenant slug, `table` = table number. Either this pair or a
   * legacy `qrToken` must be present — the server resolves the exact table
   * row the order is bound to (→ kitchen display routing).
   */
  cafe?: string;
  table?: number;
  /** Legacy table reference (pre-deterministic printed QR codes). */
  qrToken?: string;
  /**
   * checkout: true — convert the table's DB-persisted shared cart into an
   * order (the cart IS the order source; `items` is then rejected).
   */
  checkout?: boolean;
  items?: { menuItemId: string; quantity: number; notes?: string }[];
  customerName?: string;
  /** Phase 8 — loyalty member token (from the QR-menu loyalty sign-in). */
  loyaltyToken?: string;
  /** Phase 8 — reward to redeem against this order at checkout. */
  rewardId?: string;
}

/* ------------------------------ tenant settings ------------------------------ */

export interface TenantSettingsDTO {
  name: string;
  address: string | null;
  phone: string | null;
  currency: string;
  taxRate: number;
  autoPrintOnOrder: boolean;
  autoPrintOnSettle: boolean;
  /** Idle-table alert threshold in minutes (0 = disabled). */
  idleTableAlertMin: number;
  /** Financial threshold (tenant currency) that marks a waste event "high". */
  wasteAlertCost: number;
}

/* ------------------------------ Phase 3: analytics ------------------------------ */

export interface AnalyticsHourPoint {
  hour: number; // 0–23
  orders: number;
  revenue: number;
}

export interface PaymentMethodTotal {
  method: string; // CASH | CARD | MOBILE
  count: number;
  amount: number;
}

export interface CategoryRevenuePoint {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  revenue: number;
  qty: number;
}

export interface AnalyticsKpis {
  grossRevenue: number; // sum of non-cancelled order totals (tax inclusive)
  netRevenue: number; // gross − collected tax
  taxCollected: number;
  totalOrders: number; // non-cancelled orders in range
  avgOrderValue: number;
  activeOrders: number; // live PENDING/PREPARING/READY count (not range-bound)
  cogs: number; // estimated cost of goods sold in range (recipes + unit costs)
  netProfit: number; // net revenue − COGS
  lowStockCount: number; // ingredients at/below their alert threshold (live)
}

export interface AnalyticsOverview {
  range: { from: string; to: string };
  currency: string;
  kpis: AnalyticsKpis;
  revenueSeries: DayPoint[];
  hourly: AnalyticsHourPoint[];
  topItems: TopItem[];
  categoryRevenue: CategoryRevenuePoint[];
  paymentTotals: PaymentMethodTotal[];
}

/* ------------------------------ Phase 3: financial reports ------------------------------ */

export interface ReportDailyRow {
  date: string; // YYYY-MM-DD
  orders: number;
  gross: number;
  tax: number;
  net: number;
}

export interface ReportItemRow {
  name: string;
  qty: number;
  revenue: number;
}

export interface FinancialReport {
  tenant: {
    name: string;
    currency: string;
    taxRate: number;
    address: string | null;
    phone: string | null;
  };
  range: { from: string; to: string; days: number };
  generatedAt: string;
  summary: {
    grossRevenue: number;
    netRevenue: number;
    taxCollected: number;
    totalOrders: number;
    avgOrderValue: number;
    paidOrders: number;
    unpaidOrders: number;
    cancelledOrders: number;
    paymentTotals: PaymentMethodTotal[];
    invoiceCount: number;
    invoiceTotal: number;
  };
  daily: ReportDailyRow[];
  items: ReportItemRow[];
  categories: CategoryRevenuePoint[];
}

/* ------------------------------ Phase 3: profit & margins ------------------------------ */

export interface MarginItemRow {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  categoryName: string | null;
  price: number;
  cost: number; // per serving (recipe-derived, or the direct unit cost)
  margin: number; // price − cost
  marginPct: number;
  costConfigured: boolean; // false when no recipe AND no direct cost is set
  qtySold: number;
  revenue: number;
  profit: number; // qtySold × margin over the range
}

export interface MarginCategoryRow {
  id: string | null;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  itemCount: number;
  qtySold: number;
  revenue: number;
  cost: number;
  profit: number;
  avgMarginPct: number; // revenue-weighted average margin
}

export interface MarginsInsight {
  range: { from: string; to: string };
  currency: string;
  summary: {
    totalRevenue: number;
    totalCost: number;
    totalProfit: number;
    avgMarginPct: number;
    lossItems: number; // items with a negative margin
    unconfiguredItems: number; // items with no cost configuration at all
  };
  items: MarginItemRow[];
  categories: MarginCategoryRow[];
}

/* ------------------------------ Phase 3: inventory ------------------------------ */

export interface IngredientDTO {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string; // g | ml | unit
  unitCost: number;
  stockQty: number;
  lowStockAt: number;
  isLow: boolean;
  usedInCount: number; // how many menu items reference it in their recipe
  updatedAt: string;
}

export interface StockMovementDTO {
  id: string;
  ingredientId: string;
  ingredientName: string;
  delta: number; // + restock / − consumption
  reason: string; // RESTOCK | ORDER | ADJUSTMENT
  note: string | null;
  actorName: string;
  createdAt: string;
}

export interface RecipeLineDTO {
  ingredientId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  qty: number; // per serving
  unitCost: number;
  lineCost: number; // qty × unitCost
}

export interface RecipeDTO {
  menuItemId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  categoryId: string | null;
  categoryName: string | null;
  price: number;
  imageUrl: string | null;
  unitCost: number | null; // direct per-serving cost override
  costPerServing: number; // recipe cost when lines exist, else unitCost ?? 0
  lines: RecipeLineDTO[];
}

/* ------------------------------ analytics (Phase 1/2 legacy) ------------------------------ */

export interface DayPoint {
  date: string;
  label: string;
  revenue: number;
  orders: number;
}

export interface TopItem {
  name: string;
  qty: number;
  revenue: number;
}

export interface TenantOverview {
  todayRevenue: number;
  todayOrders: number;
  totalRevenue: number;
  totalOrders: number;
  menuCount: number;
  staffCount: number;
  weekSeries: DayPoint[];
  topItems: TopItem[];
  recentOrders: OrderDTO[];
  /** Phase 5 — kitchen waste over the last 7 days (cost + servings). */
  waste7d: { cost: number; servings: number };
}

export interface SignupPoint {
  date: string;
  label: string;
  count: number;
}

export interface RecentTenant {
  id: string;
  name: string;
  status: TenantStatus;
  plan: Plan;
  createdAt: string;
  ownerName: string;
  ownerEmail: string;
}

export interface AdminStats {
  totalTenants: number;
  activeTenants: number;
  trialTenants: number;
  suspendedTenants: number;
  pendingTenants: number;
  pendingAlerts: number;
  totalUsers: number;
  totalOrders: number;
  totalRevenue: number;
  signups: SignupPoint[];
  planDistribution: { plan: Plan; count: number }[];
  recentTenants: RecentTenant[];
}

export interface AdminTenantRow {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  plan: Plan;
  createdAt: string;
  ownerName: string;
  ownerEmail: string;
  userCount: number;
  orderCount: number;
  revenue: number;
}

export interface TenantUserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

/** Team member row for the café Owner's staff management view. */
export interface StaffRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface AdminTenantDetail {
  tenant: AdminTenantRow;
  users: TenantUserRow[];
  menuCount: number;
  recentOrders: OrderDTO[];
}

/* ── #54: Multi-channel immediate Super Admin alerts ─────────────────────── */

export type AdminAlertKind = "REGISTRATION" | "PAYMENT_SUBMISSION";
export type AdminAlertChannel = "EMAIL" | "SMS";
export type AdminAlertDelivery = "SENT" | "LOGGED" | "FAILED";

export interface AdminAlertDTO {
  id: string;
  kind: AdminAlertKind;
  channel: AdminAlertChannel;
  recipient: string;
  subject: string;
  body: string;
  tenantId: string | null;
  tenantName: string | null;
  payload: Record<string, unknown>;
  status: AdminAlertDelivery;
  deliveredAt: string | null;
  createdAt: string;
}

export interface AdminAlertsResponse {
  alerts: AdminAlertDTO[];
  /** Count of alerts created within the last 24h (the live badge hint). */
  recentCount: number;
}

export interface AuditEntry {
  id: string;
  actorEmail: string;
  actorName: string;
  action: string;
  targetType: string | null;
  targetName: string | null;
  details: string | null;
  createdAt: string;
}

/* ------------------------------ Phase 4: Smart Module ------------------------------ */

export const WEATHER_CONDITIONS = ["SUNNY", "PARTLY_CLOUDY", "CLOUDY", "RAINY", "STORM", "WINDY"] as const;
export type WeatherCondition = (typeof WEATHER_CONDITIONS)[number];

export const PRICING_TRIGGERS = ["PEAK_HOURS", "LOW_DEMAND", "SCHEDULE"] as const;
export type PricingTrigger = (typeof PRICING_TRIGGERS)[number];

export const PRICING_SCOPES = ["ALL", "HIGH_MARGIN", "CATEGORY"] as const;
export type PricingScope = (typeof PRICING_SCOPES)[number];

export type TempPreference = "HOT" | "COLD" | "NEUTRAL";

export interface WeatherDayDTO {
  date: string; // YYYY-MM-DD
  condition: WeatherCondition;
  tempHigh: number;
  tempLow: number;
  source: "SIMULATED" | "MANUAL";
}

export interface CalendarEventDTO {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  impactFactor: number;
  notes: string | null;
}

export interface PricingRuleDTO {
  id: string;
  name: string;
  trigger: PricingTrigger;
  daysOfWeek: number[]; // 0=Sunday..6=Saturday
  startMinute: number;
  endMinute: number;
  scope: PricingScope;
  categoryId: string | null;
  categoryName: string | null;
  marginThreshold: number;
  adjustmentPct: number;
  minMarginPct: number;
  priority: number;
  isActive: boolean;
  createdAt: string;
}

/** Effective price of one menu item at the moment of computation. */
export interface PricePreviewItem {
  menuItemId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  categoryName: string | null;
  basePrice: number;
  cost: number; // per serving
  baseMarginPct: number;
  adjustedPrice: number;
  adjustmentPct: number;
  ruleId: string | null;
  ruleName: string | null;
  clamped: boolean; // guardrail clamped the adjustment
  finalMarginPct: number;
  hasRule: boolean; // an active rule currently applies
}

export interface PriceAdjustmentLogDTO {
  id: string;
  itemName: string;
  ruleName: string;
  basePrice: number;
  adjustedPrice: number;
  adjustmentPct: number;
  finalMarginPct: number;
  clamped: boolean;
  source: "ORDER" | "PREVIEW";
  createdAt: string;
}

/** One forecast horizon day with the factors that shaped it. */
export interface ForecastDayDTO {
  date: string; // YYYY-MM-DD
  condition: WeatherCondition;
  tempHigh: number;
  tempLow: number;
  weatherSource: "SIMULATED" | "MANUAL";
  eventFactor: number;
  eventTitles: string[];
}

export interface ForecastItemDayDTO {
  date: string;
  predictedDemand: number;
  suggestedPrep: number;
  expectedSurplus: number;
  confidence: number; // 0–1 — persisted & audited
  baseDemand: number;
  dowFactor: number;
  weatherFactor: number;
  eventFactor: number;
  trendFactor: number;
}

export interface ForecastItemDTO {
  menuItemId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  categoryName: string | null;
  available: boolean;
  totalPredicted: number; // horizon total
  avgConfidence: number;
  perDay: ForecastItemDayDTO[]; // aligned with the run's days[]
}

export interface PrepIngredientRowDTO {
  ingredientId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  neededQty: number;
  stockQty: number;
  shortfall: number;
  isLow: boolean;
}

export interface PrepPlanDayDTO {
  date: string;
  ingredients: PrepIngredientRowDTO[];
}

export interface ForecastRunDTO {
  runId: string;
  createdAt: string;
  horizonDays: number;
  dataWindowDays: number; // tenant-wide days with sales in the training window
  avgConfidence: number;
  currency: string;
  days: ForecastDayDTO[];
  items: ForecastItemDTO[];
  prepByDay: PrepPlanDayDTO[];
}

export interface ForecastRunHistoryEntry {
  runId: string;
  createdAt: string;
  itemCount: number;
  horizonDays: number;
  avgConfidence: number;
}

export interface SmartForecastResponse {
  hasRun: boolean;
  run: ForecastRunDTO | null;
  history: ForecastRunHistoryEntry[];
  currency: string;
}

export interface SmartPricingResponse {
  currency: string;
  now: string;
  rules: PricingRuleDTO[];
  preview: PricePreviewItem[];
  logs: PriceAdjustmentLogDTO[];
}

export interface SmartInsightResponse {
  text: string;
  model: string;
  generatedAt: string;
}

/* ------------------------------ Phase 5: Waste Tracking ------------------------------ */

export const WASTE_SOURCES = ["SCALE", "POS", "MANUAL"] as const;
export type WasteSource = (typeof WASTE_SOURCES)[number];

export const WASTE_REASONS = [
  "OVER_PREP",
  "EXPIRED",
  "SPILLED",
  "QUALITY",
  "CUSTOMER_RETURN",
  "PREP_ERROR",
  "OTHER",
] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];

/** Reasons that indicate PREP EXCESS (addressable by prep tuning). */
export const OVER_PREP_WASTE_REASONS: readonly WasteReason[] = ["OVER_PREP", "EXPIRED"];

export const WASTE_SHIFTS = ["MORNING", "AFTERNOON", "EVENING"] as const;
export type WasteShift = (typeof WASTE_SHIFTS)[number];

/** One ingredient-loss line computed from a recipe standard. */
export interface IngredientLossLine {
  ingredientId: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  qty: number; // lost quantity
  unitCost: number;
  cost: number; // qty × unitCost
  recipeQty: number; // recipe standard per serving
}

/** Result of expanding a discard against its recipe standard. */
export interface WasteAnalysis {
  kind: "MENU_ITEM" | "INGREDIENT";
  servings: number;
  servingWeightGrams: number | null; // recipe-standard serving weight (g + ml)
  measuredWeightGrams: number | null;
  method: "WEIGHT" | "SERVINGS";
  lines: IngredientLossLine[];
  estimatedCost: number;
  costConfigured: boolean;
}

export interface WasteLogDTO {
  id: string;
  kind: "MENU_ITEM" | "INGREDIENT";
  menuItemId: string | null;
  itemName: string;
  ingredientId: string | null;
  ingredientName: string | null;
  source: WasteSource;
  reason: WasteReason;
  shift: WasteShift;
  weightGrams: number | null;
  servings: number;
  method: "WEIGHT" | "SERVINGS";
  estimatedCost: number;
  note: string | null;
  actorName: string;
  createdAt: string;
  lossLines: IngredientLossLine[];
}

/** Stock movements created by one waste log (scale/POS deduction impact). */
export interface WasteStockImpact {
  ingredientId: string;
  name: string;
  delta: number; // negative
}

export interface LogWasteResponse {
  log: WasteLogDTO;
  analysis: WasteAnalysis;
  stockImpact: WasteStockImpact[];
}

/** Menu item row for the waste logging form (scale + POS quick log). */
export interface WasteContextItem {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  categoryName: string | null;
  price: number;
  costPerServing: number;
  servingWeightGrams: number | null; // null → servings-based logging only
  recipeLineCount: number;
  imageUrl: string | null;
  available: boolean;
}

export interface WasteContextIngredient {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  unitCost: number;
  stockQty: number;
}

export interface WasteContextResponse {
  items: WasteContextItem[];
  ingredients: WasteContextIngredient[];
}

export interface WasteKpis {
  totalCost: number;
  totalServings: number;
  logCount: number;
  todayCost: number;
  recoverableCost: number; // OVER_PREP + EXPIRED cost — addressable via prep tuning
  costPerDay: number;
  worstItemName: string | null;
  worstItemCost: number;
}

export interface WasteDayPoint {
  date: string;
  label: string;
  cost: number;
  servings: number;
}

export interface WasteReasonSlice {
  reason: WasteReason;
  cost: number;
  servings: number;
  count: number;
}

export interface WasteItemRow {
  menuItemId: string | null;
  name: string;
  cost: number;
  servings: number;
  count: number;
}

export interface WasteShiftSlice {
  shift: WasteShift;
  cost: number;
  count: number;
}

export interface WasteIngredientRow {
  ingredientId: string | null;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  unit: string;
  qty: number;
  cost: number;
}

export interface WasteAnalytics {
  range: { from: string; to: string; days: number };
  currency: string;
  kpis: WasteKpis;
  series: WasteDayPoint[];
  byReason: WasteReasonSlice[];
  byShift: WasteShiftSlice[];
  byItem: WasteItemRow[];
  byIngredient: WasteIngredientRow[];
  recentLogs: WasteLogDTO[];
}

export interface PrepAdjustmentDTO {
  id: string;
  menuItemId: string;
  itemName: string;
  nameAr: string | null;
  nameFr: string | null;
  currentPrep: number;
  suggestedPrep: number;
  delta: number; // suggested − current (negative = cut)
  demandAvg: number;
  soldQty: number;
  wasteQty: number;
  overPrepWasteQty: number;
  windowDays: number;
  dailySaving: number;
  confidence: number; // 0–1
  status: "PENDING" | "ACCEPTED" | "DISMISSED";
  createdAt: string;
}

export interface PrepRunResponse {
  generated: number;
  suggestions: PrepAdjustmentDTO[];
}

export interface PrepListResponse {
  pending: PrepAdjustmentDTO[];
  history: PrepAdjustmentDTO[];
}

export interface SpecialCompositionLine {
  ingredientId: string;
  name: string;
  unit: string;
  qty: number; // per serving
  unitCost: number;
  cost: number;
}

export interface SpecialSuggestionDTO {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  description: string;
  descriptionAr: string | null;
  descriptionFr: string | null;
  baseMenuItemId: string | null;
  baseItemName: string;
  surplusIngredientId: string;
  surplusIngredientName: string;
  surplusQty: number;
  servingsFromSurplus: number;
  composition: SpecialCompositionLine[];
  estimatedCost: number;
  suggestedPrice: number;
  marginPct: number;
  potentialRecovery: number;
  confidence: number;
  source: "AI" | "RULE";
  status: "PENDING" | "PUBLISHED" | "DISMISSED";
  publishedMenuItemId: string | null;
  createdAt: string;
}

export interface SpecialsRunResponse {
  generated: number;
  suggestions: SpecialSuggestionDTO[];
}

export interface SpecialsListResponse {
  pending: SpecialSuggestionDTO[];
  history: SpecialSuggestionDTO[];
}

/* ------------------------------ Phase 6: notifications ------------------------------ */

/**
 * Realtime notification & alert engine types. Every notification is persisted
 * per-recipient (fan-out), tenant-isolated, localized on the CLIENT via
 * `notif.<TYPE>.title` / `notif.<TYPE>.message` i18n keys + the `payload` map —
 * the stored `title`/`message` strings are the canonical English fallback.
 */
export const NOTIFICATION_TYPES = [
  "ORDER_NEW",
  "ORDER_READY",
  "ORDER_CANCELLED",
  "BILL_REQUESTED",
  "TABLE_IDLE",
  "STOCK_LOW",
  "STOCK_OUT",
  "WASTE_HIGH",
  "PREP_ADJUSTMENT",
  "SURPLUS_SPECIAL",
  "STAFF_JOINED",
  "STAFF_ROLE_CHANGED",
  "TRIAL_EXPIRING",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Distinct alert chimes: pleasant double-chime vs soft urgent pulse. */
export type NotificationSoundKind = "action" | "urgent";

/** Which chime a notification type plays (client-side audio alert system). */
export const NOTIFICATION_SOUNDS: Record<NotificationType, NotificationSoundKind> = {
  ORDER_NEW: "action",
  ORDER_READY: "action",
  ORDER_CANCELLED: "urgent",
  BILL_REQUESTED: "action",
  TABLE_IDLE: "urgent",
  STOCK_LOW: "urgent",
  STOCK_OUT: "urgent",
  WASTE_HIGH: "urgent",
  PREP_ADJUSTMENT: "action",
  SURPLUS_SPECIAL: "action",
  STAFF_JOINED: "action",
  STAFF_ROLE_CHANGED: "action",
  TRIAL_EXPIRING: "urgent",
};

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  /** Canonical fallback text (client localizes via type + payload). */
  title: string;
  message: string;
  /** Hash-route deep link, e.g. "dashboard/orders" or "kitchen". */
  link: string | null;
  /** Localization params: {table, number, count, item, name...}. */
  payload: Record<string, string | number>;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationsResponse {
  notifications: NotificationDTO[];
  unread: number;
  soundMuted: boolean;
}

/* ------------------------------ Phase 8: Digital Loyalty & Rewards ------------------------------ */

export type LoyaltyTierKey = "BRONZE" | "SILVER" | "GOLD" | "PLATINUM";
export type RewardTypeKey = "PERCENT_DISCOUNT" | "AMOUNT_OFF" | "FREE_ITEM";

/** One reward in the tenant's catalog (staff CRUD + customer catalog views). */
export interface RewardDTO {
  id: string;
  name: string;
  nameAr: string | null;
  nameFr: string | null;
  description: string | null;
  descriptionAr: string | null;
  descriptionFr: string | null;
  type: RewardTypeKey;
  /** % for PERCENT_DISCOUNT (1–90) | amount for AMOUNT_OFF (> 0) | 0 for FREE_ITEM. */
  value: number;
  /** PERCENT_DISCOUNT cap in tenant currency (null = uncapped). */
  maxDiscountAmount: number | null;
  /** FREE_ITEM: the granted menu item. */
  menuItemId: string | null;
  menuItemName: string | null;
  menuItemNameAr: string | null;
  menuItemNameFr: string | null;
  pointsCost: number;
  minSubtotal: number;
  isActive: boolean;
  createdAt: string;
}

/** A registered loyalty member (role CUSTOMER) with gamification state. */
export interface LoyaltyMemberDTO {
  id: string;
  name: string;
  email: string;
  /** Loyalty Integration — the guest's wallet phone number (frictionless
   *  identification; null for email+PIN members). */
  phone: string | null;
  points: number;
  lifetimePoints: number;
  tier: LoyaltyTierKey;
  /** Accrual speed bonus of the current tier (1, 1.1, 1.25, 1.5). */
  tierMultiplier: number;
  nextTier: LoyaltyTierKey | null;
  nextTierThreshold: number | null;
  pointsToNextTier: number;
  visitCount: number;
  joinedAt: string;
}

/** One ledger entry: accrual (+), redemption (−) or staff adjustment (±). */
export interface LoyaltyTransactionDTO {
  id: string;
  kind: "ACCRUAL" | "REDEMPTION" | "ADJUSTMENT";
  /** Signed points: + earned, − spent, ± adjusted. */
  points: number;
  orderNumber: number | null;
  rewardId: string | null;
  rewardName: string | null;
  discountAmount: number;
  clamped: boolean;
  note: string | null;
  createdAt: string;
  /** Present on staff-side listings (null on member-facing payloads). */
  memberName: string | null;
  memberEmail: string | null;
}

/** GET /api/public/loyalty/profile — the member's wallet payload. */
export interface LoyaltyProfileResponse {
  profile: LoyaltyMemberDTO;
  rewards: RewardDTO[];
  transactions: LoyaltyTransactionDTO[];
  affordableRewardIds: string[];
}

/** Aggregated loyalty payload for the staff dashboard view. */
export interface LoyaltyOverviewResponse {
  settings: {
    pointsPerUnit: number;
    marginFloorPct: number;
  };
  stats: {
    memberCount: number;
    activeRewards: number;
    pointsIssued: number; // SUM(+ACCRUAL) + SUM(+ADJUSTMENT)
    pointsRedeemed: number; // SUM(−REDEMPTION) magnitude
    pointsOutstanding: number; // balances sum (issued − redeemed)
    discountTotal: number; // currency value of redeemed discounts
    accrualCount: number;
    redemptionCount: number;
  };
  rewards: RewardDTO[];
  members: LoyaltyMemberDTO[];
  transactions: LoyaltyTransactionDTO[];
}
