// #54 — client-safe platform contact constants.
//
// Kept separate from src/lib/admin-alerts.ts (which imports the Prisma client
// and is therefore server-only) so client components — the pending
// verification gate, the Contact page, the admin portal — can share the exact
// same Super Admin destinations.

/** The Super Admin's direct alert phone (SMS channel destination). */
export const ADMIN_SMS_PHONE = "+212621862014";
