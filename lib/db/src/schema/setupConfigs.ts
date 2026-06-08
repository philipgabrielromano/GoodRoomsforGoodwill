import { pgTable, serial, text, integer, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const setupConfigsTable = pgTable("setup_configs", {
  id: serial("id").primaryKey(),
  value: text("value").notNull().unique(),
  label: text("label").notNull(),
  capacity: integer("capacity").notNull().default(10),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
});

export const insertSetupConfigSchema = createInsertSchema(setupConfigsTable).omit({ id: true });
export type InsertSetupConfig = z.infer<typeof insertSetupConfigSchema>;
export type SetupConfig = typeof setupConfigsTable.$inferSelect;
