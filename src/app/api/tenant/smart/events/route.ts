import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { parseDayKey, startOfDay } from "@/lib/weather";
import type { CalendarEventDTO } from "@/lib/types";

function toEventDTO(e: { id: string; date: Date; title: string; impactFactor: number; notes: string | null }): CalendarEventDTO {
  return {
    id: e.id,
    date: e.date.toISOString().slice(0, 10),
    title: e.title,
    impactFactor: e.impactFactor,
    notes: e.notes,
  };
}

// GET /api/tenant/smart/events — upcoming calendar events (today onward),
// ordered by date. Tenant-scoped.
export const GET = withAuth(
  { permission: "smart:read", requireTenant: true },
  async (_req, ctx) => {
    try {
      const events = await db.calendarEvent.findMany({
        where: { tenantId: ctx.tenantId, date: { gte: startOfDay(new Date()) } },
        orderBy: { date: "asc" },
        take: 50,
      });
      return NextResponse.json({ events: events.map(toEventDTO) });
    } catch (err) {
      console.error("[tenant/smart/events GET] failed", err);
      return jsonError("Failed to load calendar events.", 500);
    }
  }
);

// POST /api/tenant/smart/events — add a demand-shifting calendar event
// (festival, match, holiday...). impactFactor multiplies that day's demand.
export const POST = withAuth(
  { permission: "smart:write", requireTenant: true },
  async (req, ctx) => {
    try {
      const body = (await req.json().catch(() => null)) as {
        title?: unknown;
        date?: unknown;
        impactFactor?: unknown;
        notes?: unknown;
      } | null;

      const title = String(body?.title ?? "").trim();
      if (title.length < 2 || title.length > 80) {
        return jsonError("Event title must be between 2 and 80 characters.", 400);
      }
      const date = parseDayKey(String(body?.date ?? ""));
      if (!date) return jsonError("A valid date (YYYY-MM-DD) is required.", 400);
      const today = startOfDay(new Date());
      const maxDay = new Date(today);
      maxDay.setDate(maxDay.getDate() + 120);
      if (date < today || date > maxDay) {
        return jsonError("The event date must be within the next 120 days.", 400);
      }
      const impactFactor = Number(body?.impactFactor ?? 1.2);
      if (!Number.isFinite(impactFactor) || impactFactor < 0.5 || impactFactor > 3) {
        return jsonError("Demand multiplier must be between 0.5 and 3.", 400);
      }
      let notes: string | null = null;
      if (body?.notes !== undefined && body?.notes !== null) {
        const trimmed = String(body.notes).trim();
        if (trimmed.length > 200) {
          return jsonError("Notes must be at most 200 characters.", 400);
        }
        notes = trimmed || null;
      }

      const event = await db.calendarEvent.create({
        data: { tenantId: ctx.tenantId, date, title, impactFactor, notes },
      });

      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "CALENDAR_EVENT_ADDED",
        targetType: "calendarEvent",
        targetName: event.title,
        details: JSON.stringify({ tenantId: ctx.tenantId, date: date.toISOString(), impactFactor }),
      });

      return NextResponse.json({ event: toEventDTO(event) }, { status: 201 });
    } catch (err) {
      console.error("[tenant/smart/events POST] failed", err);
      return jsonError("Failed to add the calendar event.", 500);
    }
  }
);
