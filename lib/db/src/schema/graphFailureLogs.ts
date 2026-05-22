import { pgTable, serial, text, integer, timestamp, index, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export type GraphRetryPayload =
  | {
      type: "update";
      mailboxAddress: string;
      eventId: string;
      updates: {
        subject?: string;
        body?: string;
        startDateTime?: string;
        endDateTime?: string;
        attendees?: Array<{
          organizerName: string;
          organizerEmail: string;
          extras: Array<{ email: string; displayName?: string | null; type: "required" | "optional" }>;
        }>;
      };
    }
  | {
      type: "delete";
      mailboxAddress: string;
      eventId: string;
    }
  | {
      type: "create";
      mailboxAddress: string;
      subject: string;
      startDateTime: string;
      endDateTime: string;
      organizerName: string;
      organizerEmail: string;
      body: string;
      extraAttendees?: Array<{ email: string; displayName?: string | null; type: "required" | "optional" }>;
    };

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
    // Background retry state. `payload` carries the operation context needed to
    // re-execute the Graph call; when null, the entry is not eligible for retry
    // (e.g. failures from interactive paths that already rolled back).
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    notifiedAdminAt: timestamp("notified_admin_at", { withTimezone: true }),
    payload: jsonb("payload").$type<GraphRetryPayload>(),
  },
  (t) => ({
    createdAtIdx: index("graph_failure_logs_created_at_idx").on(t.createdAt),
    acknowledgedAtIdx: index("graph_failure_logs_acknowledged_at_idx").on(t.acknowledgedAt),
    nextAttemptAtIdx: index("graph_failure_logs_next_attempt_at_idx").on(t.nextAttemptAt),
  }),
);

export const insertGraphFailureLogSchema = createInsertSchema(graphFailureLogsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertGraphFailureLog = z.infer<typeof insertGraphFailureLogSchema>;
export type GraphFailureLog = typeof graphFailureLogsTable.$inferSelect;
