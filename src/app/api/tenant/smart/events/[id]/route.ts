import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { jsonError } from "@/lib/auth";
import { withAuth } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { parseDayKey, startOfDay } from "@/lib/weather";

// PATCH /api/tenant/smart/events/[id] — edit an upcoming event. Tenant-scoped.
export const PATCH = withAuth<{ id: string }>(
  { permission: "smart:write", requireTenant: true },
  async (req, ctx, route) => {
    const { id } = await route.params;
    const existing = await db.calendarEvent.findUnique({ where: { id } });
    if (!existing || existing.tenantId !== ctx.tenantId) {
      return jsonError("Calendar event not found.", 404);
    }

    try {
      const body = (await req.json().catch(() => null)) as {
        title?: unknown;
        date?: unknown;
        impactFactor?: unknown;
        notes?: unknown;
      } | null;
      const data: Record<string, unknown> = {};

      if (body?.title !== undefined) {
        const title = String(body.title).trim();
        if (title.length < 2 || title.length > 80) {
          return jsonError("Event title must be between 2 and 80 characters.", 400);
        }
        data.title = title;
      }
      if (body?.date !== undefined) {
        const date = parseDayKey(String(body.date));
        if (!date) return jsonError("A valid date (YYYY-MM-DD) is required.", 400);
        const today = startOfDay(new Date());
        const maxDay = new Date(today);
        maxDay.setDate(maxDay.getDate() + 120);
        if (date < today || date > maxDay) {
          return jsonError("The event date must be within the next 120 days.", 400);
        }
        data.date = date;
      }
      if (body?.impactFactor !== undefined) {
        const impactFactor = Number(body.impactFactor);
        if (!Number.isFinite(impactFactor) || impactFactor < 0.5 || impactFactor > 3) {
          return jsonError("Demand multiplier must be between 0.5 and 3.", 400);
        }
        data.impactFactor = impactFactor;
      }
      if (body?.notes !== undefined) {
        const trimmed = String(body.notes ?? "").trim();
        if (trimmed.length > 200) {
          return jsonError("Notes must be at most 200 characters.", 400);
        }
        data.notes = trimmed || null;
      }

      if (!Object.keys(data).length) return jsonError("Nothing to update.", 400);

      const updated = await db.calendarEvent.update({ where: { id }, data });
      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "CALENDAR_EVENT_UPDATED",
        targetType: "calendarEvent",
        targetName: updated.title,
        details: JSON.stringify({ tenantId: ctx.tenantId, changes: Object.keys(data) }),
      });

      return NextResponse.json({
        event: {
          id: updated.id,
          date: updated.date.toISOString().slice(0, 10),
          title: updated.title,
          impactFactor: updated.impactFactor,
          notes: updated.notes,
        },
      });
    } catch (err) {
      console.error("[tenant/smart/events PATCH] failed", err);
      return jsonError("Failed to update the calendar event.", 500);
    }
  }
);

// DELETE /api/tenant/smart/events/[id] — remove an event.
export const DELETE = withAuth<{ id: string }>(
  { permission: "smart:write", requireTenant: true },
  async (_req, ctx, route) => {
    const { id } = await route.params;
    const existing = await db.calendarEvent.findUnique({ where: { id } });
    if (!existing || existing.tenantId !== ctx.tenantId) {
      return jsonError("Calendar event not found.", 404);
    }

    try {
      await db.calendarEvent.delete({ where: { id } });
      await logAudit({
        actorEmail: ctx.user.email,
        actorName: ctx.user.name,
        action: "CALENDAR_EVENT_DELETED",
        targetType: "calendarEvent",
        targetName: existing.title,
        details: JSON.stringify({ tenantId: ctx.tenantId }),
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error("[tenant/smart/events DELETE] failed", err);
      return jsonError("Failed to delete the calendar event.", 500);
    }
  }
);
