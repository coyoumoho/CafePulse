import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { toOrderDTO } from "@/lib/dto";
import type { OrderDTO } from "@/lib/types";

// GET /api/public/orders/[id] — order status polling for the customer
// tracker screen. Public: NO auth, but only the order's own data is exposed
// (no tenant internals). 404 when the order does not exist.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  try {
    const { id } = await params;
    const orderId = String(id ?? "").trim();
    if (!orderId) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }

    const order = await db.order.findUnique({
      where: { id: orderId },
      include: { table: true, invoice: true },
    });
    if (!order) {
      return NextResponse.json({ error: "Order not found." }, { status: 404 });
    }

    const dto: OrderDTO = toOrderDTO(order);
    return NextResponse.json({ order: dto });
  } catch (err) {
    console.error("[public/orders GET] failed", err);
    return NextResponse.json({ error: "Failed to load the order." }, { status: 500 });
  }
}
