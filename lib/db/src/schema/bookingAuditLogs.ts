import { pgTable, serial, text, integer, timestamp, jsonb, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export type BookingAuditChange = {
  field: string;
  before: unknown;
  after: unknown;
};

export const bookingAuditLogsTable = pgTable(
  "booking_audit_logs",
  {
    id: serial("id").primaryKey(),
    bookingId: integer("booking_id").notNull(),
    recurringGroupId: text("recurring_group_id"),
    scope: text("scope").notNull().default("single"),
    adminUserId: text("admin_user_id").notNull(),
    adminName: text("admin_name").notNull(),
    adminEmail: text("admin_email").notNull(),
    ownerEmail: text("owner_email").notNull(),
    changes: jsonb("changes").$type<BookingAuditChange[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    bookingIdIdx: index("booking_audit_logs_booking_id_idx").on(t.bookingId),
    groupIdx: index("booking_audit_logs_recurring_group_id_idx").on(t.recurringGroupId),
    createdAtIdx: index("booking_audit_logs_created_at_idx").on(t.createdAt),
  }),
);

export const insertBookingAuditLogSchema = createInsertSchema(bookingAuditLogsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertBookingAuditLog = z.infer<typeof insertBookingAuditLogSchema>;
export type BookingAuditLog = typeof bookingAuditLogsTable.$inferSelect;
