import { pgTable, serial, text, integer, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const equipmentItemsTable = pgTable("equipment_items", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export const insertEquipmentItemSchema = createInsertSchema(equipmentItemsTable).omit({ id: true });
export type InsertEquipmentItem = z.infer<typeof insertEquipmentItemSchema>;
export type EquipmentItem = typeof equipmentItemsTable.$inferSelect;
