// Server-side realtime broadcast helper (fire-and-forget).
//
// Relays events to the kitchen-service hub's internal HTTP API (:3032), which
// fans them out to every socket.io client subscribed to the target room.
// The call never throws: a down hub must not fail the API request that
// triggered the broadcast — clients fall back to polling.

const INTERNAL_URL = process.env.KITCHEN_SERVICE_INTERNAL_URL || "http://localhost:3032";
const INTERNAL_KEY = process.env.INTERNAL_BROADCAST_KEY || "cafepulse-internal-broadcast-9f2c";

/** Broadcast `event` with `data` to every socket in `room` (e.g. "tenant:<id>"). */
export async function broadcast(room: string, event: string, data: unknown): Promise<void> {
  try {
    await fetch(`${INTERNAL_URL}/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-key": INTERNAL_KEY,
      },
      body: JSON.stringify({ room, event, data }),
    });
  } catch {
    // Fire-and-forget: silently ignore hub outages (clients poll as fallback).
  }
}
