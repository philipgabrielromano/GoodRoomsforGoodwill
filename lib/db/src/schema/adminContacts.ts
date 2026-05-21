import { pgTable, serial, text, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const adminContactsTable = pgTable("admin_contacts", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  roomId: integer("room_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertAdminContactSchema = createInsertSchema(adminContactsTable).omit({ id: true, createdAt: true });
export type InsertAdminContact = z.infer<typeof insertAdminContactSchema>;
export type AdminContact = typeof adminContactsTable.$inferSelect;
