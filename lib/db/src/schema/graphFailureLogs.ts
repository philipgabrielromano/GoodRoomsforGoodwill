import { pgTable, serial, text, integer, timestamp, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const graphFailureLogsTable = pgTable(
  "graph_failure_logs",
  {
    id: serial("id").primaryKey(),
    operation: text("operation").notNull(),
    roomId: integer("room_id"),
    bookingId: integer("booking_id"),
    errorMessage: text("error_message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    acknowledgedByEmail: text("acknowledged_by_email"),
  },
  (t) => ({
    createdAtIdx: index("graph_failure_logs_created_at_idx").on(t.createdAt),
    acknowledgedAtIdx: index("graph_failure_logs_acknowledged_at_idx").on(t.acknowledgedAt),
  }),
);

export const insertGraphFailureLogSchema = createInsertSchema(graphFailureLogsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertGraphFailureLog = z.infer<typeof insertGraphFailureLogSchema>;
export type GraphFailureLog = typeof graphFailureLogsTable.$inferSelect;
