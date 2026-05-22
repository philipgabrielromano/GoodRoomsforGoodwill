import { pgTable, serial, text, integer, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { bookingsTable } from "./bookings";

export const bookingAttendeesTable = pgTable(
  "booking_attendees",
  {
    id: serial("id").primaryKey(),
    bookingId: integer("booking_id")
      .notNull()
      .references(() => bookingsTable.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    displayName: text("display_name"),
    type: text("type").notNull().default("required"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    bookingIdIdx: index("booking_attendees_booking_id_idx").on(t.bookingId),
  }),
);

export const insertBookingAttendeeSchema = createInsertSchema(bookingAttendeesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertBookingAttendee = z.infer<typeof insertBookingAttendeeSchema>;
export type BookingAttendee = typeof bookingAttendeesTable.$inferSelect;
