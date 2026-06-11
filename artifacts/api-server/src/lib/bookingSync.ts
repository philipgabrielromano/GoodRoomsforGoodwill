import { eq } from "drizzle-orm";
import { db, bookingsTable, roomsTable, bookingAttendeesTable } from "@workspace/db";
import { isGraphConfigured, listRoomCalendarEventsDetailed, type GraphEventDetailed } from "./graph";
import { logger } from "./logger";

// Microsoft Graph's calendarView accepts at most a 1825-day (5 year) range.
// We always pull as far forward as that limit allows so imported events cover
// every future appointment, leaving room for the requested past backfill.
const MAX_RANGE_DAYS = 1825;
const DAY_MS = 24 * 60 * 60 * 1000;

export class BookingSyncNotConfiguredError extends Error {
  constructor() {
    super("Microsoft 365 is not configured — cannot sync bookings.");
    this.name = "BookingSyncNotConfiguredError";
  }
}

export interface BookingSyncResult {
  added: number;
  updated: number;
  cancelled: number;
  roomsProcessed: number;
  errors: Array<{ room: string; error: string }>;
}

interface SyncOptions {
  // How many days of past events to include (the forward window fills the rest
  // of the 1825-day budget). The hourly job uses a small value; the admin
  // backfill uses 30.
  pastDays: number;
}

function parseGraphDate(dateTime: string): Date {
  // Graph's calendarView returns UTC datetimes by default (timeZone "UTC") with
  // no trailing designator, e.g. "2024-01-15T10:00:00.0000000". Treat such bare
  // values as UTC. Leave values that already carry a "Z" or a numeric offset
  // (e.g. "+00:00") untouched so we never produce an invalid timestamp.
  const hasTz = /(Z|[+-]\d{2}:?\d{2})$/.test(dateTime);
  return new Date(hasTz ? dateTime : `${dateTime}Z`);
}

function eventOrganizer(ev: GraphEventDetailed): { name: string; email: string } | null {
  const addr = ev.organizer?.emailAddress?.address?.trim();
  if (!addr) return null;
  const name = ev.organizer?.emailAddress?.name?.trim();
  return { name: name && name.length > 0 ? name : addr, email: addr };
}

function timeKey(start: Date, end: Date): string {
  return `${start.getTime()}-${end.getTime()}`;
}

interface ImportedAttendee {
  email: string;
  displayName: string | null;
  type: "required" | "optional";
}

/**
 * Pull the human attendees out of a Graph event, skipping the room/equipment
 * resource mailbox and any addresses we already account for elsewhere (the
 * organizer is stored on the booking itself as bookedBy, and the room's own
 * mailbox is never a meeting guest). Dedupes case-insensitively by email.
 */
function eventAttendees(ev: GraphEventDetailed, excludeEmails: Iterable<string>): ImportedAttendee[] {
  const seen = new Set<string>();
  for (const e of excludeEmails) {
    const v = e.trim().toLowerCase();
    if (v) seen.add(v);
  }
  const out: ImportedAttendee[] = [];
  for (const a of ev.attendees ?? []) {
    // "resource" attendees are the room mailbox / booked equipment, not people.
    if (a.type === "resource") continue;
    const email = a.emailAddress?.address?.trim();
    if (!email) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const name = a.emailAddress?.name?.trim();
    out.push({
      email,
      displayName: name && name.length > 0 ? name : null,
      type: a.type === "optional" ? "optional" : "required",
    });
  }
  return out;
}

/** Stable signature of an attendee list for cheap change detection. */
function attendeeSignature(list: Array<{ email: string; type: string }>): string {
  return list
    .map((a) => `${a.email.toLowerCase()}:${a.type}`)
    .sort()
    .join("|");
}

/**
 * Reconcile each active room's Microsoft 365 calendar into the local bookings
 * table, importing appointments created directly in Outlook/M365 and mirroring
 * their deletions.
 *
 * Rules:
 *  - Only ever creates/updates/cancels rows with source = "m365". Rows created
 *    in the app (source = "app") are read for de-duplication but never mutated.
 *  - An M365 event already linked to an app booking (by event id, or by an
 *    exact room+time match for app bookings whose id hasn't synced yet) is
 *    skipped so the app's own events are not re-imported as duplicates.
 *  - Imported bookings whose underlying event has been cancelled or removed
 *    from M365 (within the fetched window) are cancelled locally.
 *
 * Errors are captured per-room so one bad mailbox does not abort the run.
 */
export async function syncBookingsFromM365(opts: SyncOptions): Promise<BookingSyncResult> {
  if (!isGraphConfigured()) {
    throw new BookingSyncNotConfiguredError();
  }

  const pastDays = Math.max(0, Math.min(opts.pastDays, MAX_RANGE_DAYS - 1));
  const now = Date.now();
  const windowStart = new Date(now - pastDays * DAY_MS);
  const windowEnd = new Date(now + (MAX_RANGE_DAYS - pastDays) * DAY_MS);

  const result: BookingSyncResult = {
    added: 0,
    updated: 0,
    cancelled: 0,
    roomsProcessed: 0,
    errors: [],
  };

  const rooms = await db.select().from(roomsTable).where(eq(roomsTable.active, true));

  for (const room of rooms) {
    try {
      await syncRoom(room, windowStart, windowEnd, result);
      result.roomsProcessed += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ err, roomId: room.id, mailbox: room.mailboxAddress }, "Booking sync failed for room");
      result.errors.push({ room: room.displayName, error: message });
    }
  }

  return result;
}

async function syncRoom(
  room: typeof roomsTable.$inferSelect,
  windowStart: Date,
  windowEnd: Date,
  result: BookingSyncResult,
): Promise<void> {
  const events = await listRoomCalendarEventsDetailed(
    room.mailboxAddress,
    windowStart.toISOString(),
    windowEnd.toISOString(),
  );

  // All bookings for this room — used both for matching M365 events to existing
  // rows and for the deletion-mirror pass.
  const localBookings = await db
    .select()
    .from(bookingsTable)
    .where(eq(bookingsTable.roomId, room.id));

  const byEventId = new Map<string, typeof bookingsTable.$inferSelect>();
  // App bookings whose M365 event id hasn't been recorded yet (m365EventId
  // null) are matched by exact start/end so we don't import them as duplicates.
  const appByTime = new Map<string, typeof bookingsTable.$inferSelect>();
  for (const b of localBookings) {
    if (b.m365EventId) byEventId.set(b.m365EventId, b);
    if (b.source === "app" && !b.m365EventId && b.status === "confirmed") {
      appByTime.set(timeKey(b.startAt, b.endAt), b);
    }
  }

  // Event ids that are present and active (not cancelled) in M365 right now.
  const activeEventIds = new Set<string>();
  // Local booking rows already reconciled by matching an event id this run, so
  // the deletion-mirror pass below doesn't re-process (and double-count) them.
  const handledBookingIds = new Set<number>();

  for (const ev of events) {
    const start = parseGraphDate(ev.start.dateTime);
    const end = parseGraphDate(ev.end.dateTime);
    const cancelled = ev.isCancelled === true;
    if (!cancelled) activeEventIds.add(ev.id);

    const existing = byEventId.get(ev.id);

    if (existing) {
      handledBookingIds.add(existing.id);
      // The app owns this event — never touch app-created rows.
      if (existing.source !== "m365") continue;

      if (cancelled) {
        if (existing.status !== "cancelled") {
          await db.update(bookingsTable)
            .set({ status: "cancelled" })
            .where(eq(bookingsTable.id, existing.id));
          result.cancelled += 1;
        }
        continue;
      }

      const organizer = eventOrganizer(ev);
      const title = (ev.subject ?? "").trim() || "(No title)";
      const changes: Partial<typeof bookingsTable.$inferInsert> = {};
      if (existing.startAt.getTime() !== start.getTime()) changes.startAt = start;
      if (existing.endAt.getTime() !== end.getTime()) changes.endAt = end;
      if (existing.title !== title) changes.title = title;
      if (organizer && existing.bookedByEmail !== organizer.email) changes.bookedByEmail = organizer.email;
      if (organizer && existing.bookedByName !== organizer.name) changes.bookedByName = organizer.name;
      // Re-confirm an imported booking that reappeared in M365 after being cancelled.
      if (existing.status !== "confirmed") changes.status = "confirmed";

      // Keep the imported attendee list in step with the Outlook event so edits
      // made in Outlook (added/removed guests) are reflected over time.
      const desiredAttendees = eventAttendees(ev, [organizer?.email ?? "", room.mailboxAddress]);
      const currentAttendees = await db
        .select({ email: bookingAttendeesTable.email, type: bookingAttendeesTable.type })
        .from(bookingAttendeesTable)
        .where(eq(bookingAttendeesTable.bookingId, existing.id));
      const attendeesChanged =
        attendeeSignature(currentAttendees) !== attendeeSignature(desiredAttendees);

      if (Object.keys(changes).length > 0 || attendeesChanged) {
        if (Object.keys(changes).length > 0) {
          await db.update(bookingsTable).set(changes).where(eq(bookingsTable.id, existing.id));
        }
        if (attendeesChanged) {
          await db.delete(bookingAttendeesTable).where(eq(bookingAttendeesTable.bookingId, existing.id));
          if (desiredAttendees.length > 0) {
            await db.insert(bookingAttendeesTable).values(
              desiredAttendees.map((a) => ({
                bookingId: existing.id,
                email: a.email,
                displayName: a.displayName,
                type: a.type,
              })),
            );
          }
        }
        result.updated += 1;
      }
      continue;
    }

    // No id match. Skip cancelled events with nothing to mirror.
    if (cancelled) continue;

    // An app booking at the exact same slot whose event id hasn't synced yet —
    // this is the app's own event, not a new external one. Don't duplicate it.
    if (appByTime.has(timeKey(start, end))) continue;

    const organizer = eventOrganizer(ev);
    const title = (ev.subject ?? "").trim() || "(No title)";
    const [inserted] = await db.insert(bookingsTable).values({
      roomId: room.id,
      bookedByName: organizer?.name ?? "Microsoft 365",
      bookedByEmail: organizer?.email ?? room.mailboxAddress,
      isTenantUser: true,
      title,
      startAt: start,
      endAt: end,
      // Outlook events carry no app-managed room setup or equipment request, so
      // leave these clearly blank instead of inheriting the misleading defaults
      // ("boardroom" / a phantom equipment list) that app bookings get.
      setupConfig: "",
      status: "confirmed",
      source: "m365",
      m365EventId: ev.id,
      recurringGroupId: ev.seriesMasterId ?? null,
    }).returning({ id: bookingsTable.id });

    const attendees = eventAttendees(ev, [organizer?.email ?? "", room.mailboxAddress]);
    if (attendees.length > 0) {
      await db.insert(bookingAttendeesTable).values(
        attendees.map((a) => ({
          bookingId: inserted.id,
          email: a.email,
          displayName: a.displayName,
          type: a.type,
        })),
      );
    }
    result.added += 1;
  }

  // Deletion mirror: imported bookings inside the fetched window that are no
  // longer present (and not already accounted for as a cancelled event above)
  // must have been removed in Outlook — cancel them locally.
  for (const b of localBookings) {
    if (b.source !== "m365" || b.status !== "confirmed") continue;
    if (!b.m365EventId) continue;
    if (handledBookingIds.has(b.id)) continue;
    if (b.startAt < windowStart || b.startAt > windowEnd) continue;
    if (activeEventIds.has(b.m365EventId)) continue;
    await db.update(bookingsTable)
      .set({ status: "cancelled" })
      .where(eq(bookingsTable.id, b.id));
    result.cancelled += 1;
  }
}
