import { db, adminContactsTable } from "@workspace/db";
import { logger } from "./logger";

export async function seedAdminContactsFromEnv(): Promise<void> {
  const raw = process.env["ADMIN_EMAILS"] ?? "";
  const emails = Array.from(
    new Set(
      raw
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),
  );

  if (emails.length === 0) {
    logger.info("ADMIN_EMAILS is empty; skipping admin contact seeding");
    return;
  }

  const existing = await db
    .select({ email: adminContactsTable.email })
    .from(adminContactsTable);

  const existingEmails = new Set(
    existing.map((row) => row.email.trim().toLowerCase()),
  );

  const toInsert = emails
    .filter((email) => !existingEmails.has(email))
    .map((email) => ({
      name: email.split("@")[0] ?? email,
      email,
      roomId: null,
    }));

  if (toInsert.length === 0) {
    logger.info(
      { adminEmailCount: emails.length },
      "Admin contacts already seeded; nothing to insert",
    );
    return;
  }

  const inserted = await db
    .insert(adminContactsTable)
    .values(toInsert)
    .returning({ email: adminContactsTable.email });

  logger.info(
    {
      insertedCount: inserted.length,
      insertedEmails: inserted.map((r) => r.email),
    },
    "Seeded admin notification contacts from ADMIN_EMAILS",
  );
}
