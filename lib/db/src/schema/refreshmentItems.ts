import { pgTable, serial, text, integer, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const refreshmentItemsTable = pgTable("refreshment_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  unitPriceCents: integer("unit_price_cents").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export const insertRefreshmentItemSchema = createInsertSchema(refreshmentItemsTable).omit({ id: true });
export type InsertRefreshmentItem = z.infer<typeof insertRefreshmentItemSchema>;
export type RefreshmentItem = typeof refreshmentItemsTable.$inferSelect;
