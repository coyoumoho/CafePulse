import { NextResponse } from "next/server";
import ZAI from "z-ai-web-dev-sdk";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { buildPrepPlan, getLatestForecastRun } from "@/lib/forecast";
import { LANGS, type Lang } from "@/lib/types";

// POST /api/tenant/smart/insights — AI narrative on the tenant's latest
// forecast, stock levels and pricing rules (OWNER/MANAGER only, tenant-scoped
// context only). The z-ai SDK runs strictly server-side.
//
//   body: { lang: "ar" | "en" | "fr" }   →   { text, model, generatedAt }

const LANG_NAMES: Record<Lang, string> = { ar: "Arabic", en: "English", fr: "French" };

export const POST = withAuth(
  { permission: "smart:read", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as { lang?: unknown } | null;
      const lang = String(body?.lang ?? "en");
      if (!(LANGS as readonly string[]).includes(lang)) {
        return jsonError("lang must be ar, en or fr.", 400);
      }

      const tenantId = ctx.tenantId;
      const [tenant, run, ingredients, rules] = await Promise.all([
        db.tenant.findUnique({ where: { id: tenantId } }),
        getLatestForecastRun(tenantId),
        db.ingredient.findMany({ where: { tenantId } }),
        db.pricingRule.findMany({ where: { tenantId, isActive: true } }),
      ]);
      if (!tenant) return jsonError("Café not found.", 404);

      // Compact, tenant-scoped context for the model.
      const context: Record<string, unknown> = {
        cafe: tenant.name,
        currency: tenant.currency,
        hasForecast: !!run,
      };

      if (run) {
        const prep = await buildPrepPlan(tenantId, run);
        const tomorrow = run.items
          .map((item) => ({
            item: item.name,
            category: item.categoryName,
            predictedTomorrow: item.perDay[0]?.predictedDemand ?? 0,
            suggestedPrep: item.perDay[0]?.suggestedPrep ?? 0,
            expectedSurplus: item.perDay[0]?.expectedSurplus ?? 0,
            confidence: Math.round((item.perDay[0]?.confidence ?? 0) * 100),
            weatherTomorrow: run.days[0]?.condition,
          }))
          .sort((a, b) => b.predictedTomorrow - a.predictedTomorrow)
          .slice(0, 12);
        context.forecast = {
          horizonDays: run.horizonDays,
          avgConfidencePct: Math.round(run.avgConfidence * 100),
          daysWithSalesInTrainingWindow: run.dataWindowDays,
          topItems: tomorrow,
          weather: run.days.map((d) => ({
            date: d.date,
            condition: d.condition,
            tempHigh: d.tempHigh,
            events: d.eventTitles,
          })),
        };
        context.prepShortagesTomorrow = (prep[0]?.ingredients ?? [])
          .filter((i) => i.shortfall > 0)
          .map((i) => ({ ingredient: i.name, needed: i.neededQty, stock: i.stockQty, unit: i.unit }));
      }

      context.lowStockIngredients = ingredients
        .filter((i) => i.stockQty <= i.lowStockAt)
        .map((i) => ({ ingredient: i.name, stock: i.stockQty, unit: i.unit, threshold: i.lowStockAt }));

      context.activePricingRules = rules.map((r) => ({
        name: r.name,
        trigger: r.trigger,
        scope: r.scope,
        adjustmentPct: r.adjustmentPct,
        minMarginPct: r.minMarginPct,
        windowMinutes: [r.startMinute, r.endMinute],
        days: r.daysOfWeek,
      }));

      const zai = await ZAI.create();
      const completion = await zai.chat.completions.create({
        messages: [
          {
            role: "assistant",
            content:
              "You are a café revenue-operations analyst. You receive JSON with demand-forecast, ingredient-prep, stock and dynamic-pricing data. Give concise, concrete, data-referencing recommendations a café manager can act on today: (1) what to prep and what to cut to reduce waste, (2) ingredient restocking priorities, (3) whether the current pricing rules make sense (peak premium / low-demand discounts, margin floors). Mention confidence percentages and specific numbers from the data. Format: 4 to 6 bullet lines, each starting with \"- \", no headings, no markdown bold, maximum 220 words. Write the entire answer in " +
              LANG_NAMES[lang as Lang] +
              ".",
          },
          { role: "user", content: JSON.stringify(context) },
        ],
        thinking: { type: "disabled" },
      });

      const text = completion.choices[0]?.message?.content?.trim();
      if (!text) {
        return jsonError("The AI model returned an empty response.", 502);
      }

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "AI_INSIGHTS",
        targetType: "smart",
        targetName: run?.runId ?? "-",
        details: JSON.stringify({ tenantId, lang, chars: text.length }),
      });

      const withModel = completion as { model?: string };
      return NextResponse.json({
        text,
        model: withModel.model ?? "GLM",
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error("[tenant/smart/insights POST] failed", err);
      return jsonError("Failed to generate AI insights.", 502);
    }
  }
);
