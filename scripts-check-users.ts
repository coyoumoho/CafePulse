import { db } from "./src/lib/db";
async function main() {
  const entries = await db.auditLog.findMany({
    where: { action: { in: ["PASSWORD_CHANGED", "ACCESS_DENIED"] } },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: { action: true, actorEmail: true, details: true, createdAt: true },
  });
  console.log(JSON.stringify(entries, null, 2));
}
main().finally(() => db.$disconnect());
