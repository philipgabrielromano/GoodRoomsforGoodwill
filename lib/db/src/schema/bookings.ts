import { pgTable, serial, text, integer, boolean, timestamp, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export type StoredRecurrenceRule = {
  type: "daily" | "weekly" | "custom";
  daysOfWeek?: number[];
  endDate?: string;
  occurrenceCount?: number;
};

export type BookingRefreshment = {
  name: string;
  unitPriceCents: number;
  quantity: number;
};

export const bookingsTable = pgTable("bookings", {
  id: serial("id").primaryKey(),
  roomId: integer("room_id").notNull(),
  userId: integer("user_id"),
  bookedByName: text("booked_by_name").notNull(),
  bookedByEmail: text("booked_by_email").notNull(),
  isTenantUser: boolean("is_tenant_user").notNull().default(false),
  title: text("title").notNull(),
  startAt: timestamp("start_at", { withTimezone: true }).notNull(),
  endAt: timestamp("end_at", { withTimezone: true }).notNull(),
  seatsNeeded: integer("seats_needed").notNull().default(1),
  setupConfig: text("setup_config").notNull().default("boardroom"),
  beverageFoodTables: integer("beverage_food_tables").notNull().default(0),
  equipment: jsonb("equipment").$type<string[]>(),
  refreshments: jsonb("refreshments").$type<BookingRefreshment[]>(),
  notes: text("notes"),
  status: text("status").notNull().default("confirmed"),
  source: text("source").notNull().default("app"),
  m365EventId: text("m365_event_id"),
  recurringGroupId: text("recurring_group_id"),
  recurrenceRule: jsonb("recurrence_rule").$type<StoredRecurrenceRule>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertBookingSchema = createInsertSchema(bookingsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertBooking = z.infer<typeof insertBookingSchema>;
export type Booking = typeof bookingsTable.$inferSelect;
