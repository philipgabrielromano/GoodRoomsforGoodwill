import { pgTable, serial, text, integer, boolean, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const roomsTable = pgTable("rooms", {
  id: serial("id").primaryKey(),
  displayName: text("display_name").notNull(),
  mailboxAddress: text("mailbox_address").notNull().unique(),
  capacity: integer("capacity").notNull().default(10),
  bufferMinutes: integer("buffer_minutes").notNull().default(15),
  active: boolean("active").notNull().default(true),
  guestBookable: boolean("guest_bookable").notNull().default(true),
  floor: text("floor"),
  building: text("building"),
  description: text("description"),
  setupOptions: text("setup_options").array().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertRoomSchema = createInsertSchema(roomsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertRoom = z.infer<typeof insertRoomSchema>;
export type Room = typeof roomsTable.$inferSelect;
