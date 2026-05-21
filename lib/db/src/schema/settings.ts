import { pgTable, serial, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const settingsTable = pgTable("settings", {
  id: serial("id").primaryKey(),
  defaultBufferMinutes: integer("default_buffer_minutes").notNull().default(15),
  bookingWindowDays: integer("booking_window_days").notNull().default(60),
  minBookingMinutes: integer("min_booking_minutes").notNull().default(30),
  maxBookingMinutes: integer("max_booking_minutes").notNull().default(480),
});

export const insertSettingsSchema = createInsertSchema(settingsTable).omit({ id: true });
export type InsertSettings = z.infer<typeof insertSettingsSchema>;
export type Settings = typeof settingsTable.$inferSelect;
