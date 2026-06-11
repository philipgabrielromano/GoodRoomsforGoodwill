import { Router } from "express";
import { eq, and, gt, lt, gte, lte, desc, inArray, isNull } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import { randomUUID } from "crypto";
import { db, bookingsTable, roomsTable, adminContactsTable, settingsTable, graphFailureLogsTable, bookingAuditLogsTable, bookingAttendeesTable, setupConfigsTable, equipmentItemsTable, refreshmentItemsTable, type BookingAuditChange, type StoredRecurrenceRule, type GraphRetryPayload, type BookingRefreshment } from "@workspace/db";
import { scheduleInitialRetry } from "../lib/graphRetryWorker";
import {
  CreateBookingBody,
  GetBookingParams,
  CancelBookingParams,
  UpdateBookingBody,
  ListBookingsResponse,
  ListUpcomingBookingsResponse,
  ListDayBookingsResponse,
  GetBookingResponse,
  ListBookingAuditLogsParams,
  ListBookingAuditLogsResponse,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { createRoomEvent, deleteRoomEvent, updateRoomEvent, sendNotificationEmail, isGraphConfigured, getRoomCalendarEvents, type ExtraAttendee } from "../lib/graph";

const router = Router();

const APP_TIMEZONE = "America/New_York";

type AttendeeOut = { email: string; displayName: string | null; type: "required" | "optional" };

function formatBooking(
  b: typeof bookingsTable.$inferSelect,
  roomName: string,
  attendees: AttendeeOut[] = [],
): object {
  return {
    id: b.id,
    roomId: b.roomId,
    roomName,
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    title: b.title,
    seatsNeeded: b.seatsNeeded,
    setupConfig: b.setupConfig,
    beverageFoodTables: b.beverageFoodTables,
    equipment: b.equipment ?? [],
    refreshments: b.refreshments ?? [],
    notes: b.notes ?? null,
    status: b.status,
    bookedByName: b.bookedByName,
    bookedByEmail: b.bookedByEmail,
    m365EventId: b.m365EventId ?? null,
    recurringGroupId: b.recurringGroupId ?? null,
    source: b.source,
    attendees,
    createdAt: b.createdAt.toISOString(),
  };
}

// Capacity is driven by the selected setup shape (configurable per shape in
// admin), not the Microsoft-synced room capacity. Returns null when the shape
// is unknown so callers can fall back to the room capacity.
async function getShapeCapacity(setupConfig: string): Promise<number | null> {
  const [row] = await db
    .select({ capacity: setupConfigsTable.capacity })
    .from(setupConfigsTable)
    .where(eq(setupConfigsTable.value, setupConfig))
    .limit(1);
  return row ? row.capacity : null;
}

// Keep only equipment names that exist in the active catalog (dedup, preserve order).
async function resolveEquipment(names: string[] | undefined): Promise<string[]> {
  if (!names || names.length === 0) return [];
  const rows = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.active, true));
  const valid = new Set(rows.map(r => r.name));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of names) {
    if (valid.has(n) && !seen.has(n)) { seen.add(n); out.push(n); }
  }
  return out;
}

// Resolve requested refreshments against the active catalog, snapshotting the
// current unit price so historical bookings are unaffected by later price edits.
async function resolveRefreshments(
  items: { name: string; quantity: number }[] | undefined,
): Promise<BookingRefreshment[]> {
  if (!items || items.length === 0) return [];
  const rows = await db.select().from(refreshmentItemsTable).where(eq(refreshmentItemsTable.active, true));
  const byName = new Map(rows.map(r => [r.name, r]));
  const out: BookingRefreshment[] = [];
  for (const it of items) {
    const match = byName.get(it.name);
    if (match && it.quantity > 0) {
      out.push({ name: match.name, unitPriceCents: match.unitPriceCents, quantity: it.quantity });
    }
  }
  return out;
}

async function loadAttendeesMap(
  bookingIds: number[],
): Promise<Map<number, AttendeeOut[]>> {
  const map = new Map<number, AttendeeOut[]>();
  if (bookingIds.length === 0) return map;
  const rows = await db
    .select()
    .from(bookingAttendeesTable)
    .where(inArray(bookingAttendeesTable.bookingId, bookingIds));
  for (const r of rows) {
    const list = map.get(r.bookingId) ?? [];
    list.push({
      email: r.email,
      displayName: r.displayName ?? null,
      type: (r.type === "optional" ? "optional" : "required"),
    });
    map.set(r.bookingId, list);
  }
  return map;
}

function normalizeAttendees(
  input: Array<{ email: string; displayName?: string | null; type: "required" | "optional" }> | undefined,
  organizerEmail: string,
): Array<{ email: string; displayName: string | null; type: "required" | "optional" }> {
  if (!input || input.length === 0) return [];
  const seen = new Set<string>([organizerEmail.toLowerCase()]);
  const out: Array<{ email: string; displayName: string | null; type: "required" | "optional" }> = [];
  for (const a of input) {
    const email = (a.email ?? "").trim();
    if (!email) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      email,
      displayName: a.displayName?.trim() || null,
      type: a.type === "optional" ? "optional" : "required",
    });
  }
  return out;
}

async function recordBookingAudit(
  scope: "single" | "series",
  bookingIds: number[],
  recurringGroupId: string | null,
  ownerEmail: string,
  admin: { id: string; name: string; email: string },
  changes: BookingAuditChange[],
): Promise<void> {
  if (bookingIds.length === 0 || changes.length === 0) return;
  try {
    await db.insert(bookingAuditLogsTable).values(
      bookingIds.map((bookingId) => ({
        bookingId,
        recurringGroupId,
        scope,
        adminUserId: String(admin.id),
        adminName: admin.name,
        adminEmail: admin.email,
        ownerEmail,
        changes,
      })),
    );
  } catch {
    // Best-effort audit logging; never break the request path.
  }
}

function diffBookingFields(
  before: typeof bookingsTable.$inferSelect,
  after: Partial<typeof bookingsTable.$inferInsert>,
): BookingAuditChange[] {
  const changes: BookingAuditChange[] = [];
  const normalize = (v: unknown): unknown => (v instanceof Date ? v.toISOString() : v ?? null);
  const trackedFields: Array<keyof typeof bookingsTable.$inferInsert> = [
    "title",
    "seatsNeeded",
    "setupConfig",
    "notes",
    "roomId",
    "startAt",
    "endAt",
  ];
  for (const field of trackedFields) {
    if (!(field in after)) continue;
    const beforeVal = normalize((before as Record<string, unknown>)[field as string]);
    const afterVal = normalize((after as Record<string, unknown>)[field as string]);
    if (beforeVal !== afterVal) {
      changes.push({ field: field as string, before: beforeVal, after: afterVal });
    }
  }
  return changes;
}

async function logGraphFailure(
  operation: string,
  roomId: number | null,
  bookingId: number | null,
  errorMessage: string,
): Promise<void> {
  try {
    await db.insert(graphFailureLogsTable).values({
      operation,
      roomId,
      bookingId,
      errorMessage: errorMessage.slice(0, 2000),
    });
  } catch {
    // Best-effort logging; never let it break the request path.
  }
}

/**
 * Log a graph failure AND queue it for automatic background retry. Used at
 * call sites where the booking has already been written to the DB but the
 * Microsoft 365 sync failed — the retry worker will re-run the operation
 * using `payload` and only escalate to admins if retries are exhausted.
 */
async function logGraphFailureWithRetry(
  operation: string,
  roomId: number | null,
  bookingId: number | null,
  errorMessage: string,
  payload: GraphRetryPayload,
): Promise<void> {
  try {
    const [inserted] = await db
      .insert(graphFailureLogsTable)
      .values({
        operation,
        roomId,
        bookingId,
        errorMessage: errorMessage.slice(0, 2000),
        payload,
      })
      .returning({ id: graphFailureLogsTable.id });
    if (inserted) {
      await scheduleInitialRetry(inserted.id);
    }
  } catch {
    // Best-effort logging; never let it break the request path.
  }
}

async function sendGraphFailureNotification(
  operation: "create" | "delete" | "update",
  roomId: number,
  roomName: string,
  mailboxAddress: string,
  details: string,
): Promise<void> {
  const globalContacts = await db.select().from(adminContactsTable).where(
    isNull(adminContactsTable.roomId),
  );
  const roomContacts = await db.select().from(adminContactsTable).where(
    eq(adminContactsTable.roomId, roomId),
  );
  const allContacts = [...globalContacts, ...roomContacts];

  const opLabel = operation === "create" ? "created" : operation === "delete" ? "deleted" : "updated";
  const subject = `[Room Booking] Microsoft 365 Calendar Error — ${roomName}`;
  const content =
    `A Microsoft 365 calendar event could not be ${opLabel} for room "${roomName}" (${mailboxAddress}).\n\n` +
    `${details}\n\n` +
    `Please verify the room mailbox has Calendars.ReadWrite permission and that the Graph token is valid.`;

  for (const contact of allContacts) {
    await sendNotificationEmail(contact.name, contact.email, subject, content);
  }
}

async function sendBookingNotifications(
  booking: typeof bookingsTable.$inferSelect,
  roomName: string,
  action: "created" | "cancelled",
): Promise<void> {
  const contacts = await db.select().from(adminContactsTable).where(
    isNull(adminContactsTable.roomId),
  );

  const roomContacts = await db.select().from(adminContactsTable).where(
    eq(adminContactsTable.roomId, booking.roomId),
  );

  const allContacts = [...contacts, ...roomContacts];

  const actionLabel = action === "created" ? "New Booking" : "Booking Cancelled";
  const subject = `[Room Booking] ${actionLabel} — ${roomName}`;
  const content = action === "created"
    ? `A new booking has been made for ${roomName}.\n\nTitle: ${booking.title}\nBooked by: ${booking.bookedByName} (${booking.bookedByEmail})\nStart: ${booking.startAt.toISOString()}\nEnd: ${booking.endAt.toISOString()}\nSeats: ${booking.seatsNeeded}\nSetup: ${booking.setupConfig}\nNotes: ${booking.notes ?? "None"}`
    : `A booking for ${roomName} has been cancelled.\n\nTitle: ${booking.title}\nCancelled by: ${booking.bookedByName} (${booking.bookedByEmail})\nOriginal Start: ${booking.startAt.toISOString()}\nOriginal End: ${booking.endAt.toISOString()}`;

  for (const contact of allContacts) {
    await sendNotificationEmail(contact.name, contact.email, subject, content);
  }
}

async function sendBookingRescheduledNotification(
  before: typeof bookingsTable.$inferSelect,
  after: typeof bookingsTable.$inferSelect,
  beforeRoomName: string,
  afterRoomName: string,
  admin: { name: string; email: string },
): Promise<void> {
  const subject = `[Room Booking] Your booking was rescheduled — ${after.title}`;

  const timeChanged =
    before.startAt.getTime() !== after.startAt.getTime() ||
    before.endAt.getTime() !== after.endAt.getTime();
  const roomChanged = before.roomId !== after.roomId;

  const lines: string[] = [
    `Hi ${after.bookedByName},`,
    "",
    `An administrator (${admin.name} <${admin.email}>) has rescheduled your booking "${after.title}".`,
    "",
    "New details:",
    `  Room: ${afterRoomName}`,
    `  Start: ${after.startAt.toISOString()}`,
    `  End: ${after.endAt.toISOString()}`,
    "",
    "What changed:",
  ];
  if (roomChanged) {
    lines.push(`  Room: ${beforeRoomName} → ${afterRoomName}`);
  }
  if (timeChanged) {
    lines.push(`  Start: ${before.startAt.toISOString()} → ${after.startAt.toISOString()}`);
    lines.push(`  End: ${before.endAt.toISOString()} → ${after.endAt.toISOString()}`);
  }
  lines.push("");
  lines.push("If you have questions, please reply to this email or contact the administrator.");
  const content = lines.join("\n");

  // Notify the booker.
  await sendNotificationEmail(after.bookedByName, after.bookedByEmail, subject, content);

  // Notify admin contacts (global + the rooms involved, deduped by email).
  const roomIds = roomChanged ? [before.roomId, after.roomId] : [after.roomId];
  const [globalContacts, roomContacts] = await Promise.all([
    db.select().from(adminContactsTable).where(isNull(adminContactsTable.roomId)),
    db.select().from(adminContactsTable).where(inArray(adminContactsTable.roomId, roomIds)),
  ]);
  const seen = new Set<string>([after.bookedByEmail.toLowerCase()]);
  for (const contact of [...globalContacts, ...roomContacts]) {
    const key = contact.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    await sendNotificationEmail(contact.name, contact.email, subject, content);
  }
}

async function sendBookingCancelledByAdminNotification(
  booking: typeof bookingsTable.$inferSelect,
  roomName: string,
  admin: { name: string; email: string },
): Promise<void> {
  const subject = `[Room Booking] Your booking was cancelled — ${booking.title}`;
  const lines: string[] = [
    `Hi ${booking.bookedByName},`,
    "",
    `An administrator (${admin.name} <${admin.email}>) has cancelled your booking "${booking.title}".`,
    "",
    "Original details:",
    `  Room: ${roomName}`,
    `  Start: ${booking.startAt.toISOString()}`,
    `  End: ${booking.endAt.toISOString()}`,
    "",
    "If you have questions, please reply to this email or contact the administrator.",
  ];
  await sendNotificationEmail(booking.bookedByName, booking.bookedByEmail, subject, lines.join("\n"));
}

async function sendBookingSeriesCancelledByAdminNotification(
  seriesBookings: Array<typeof bookingsTable.$inferSelect>,
  roomMap: Map<number, typeof roomsTable.$inferSelect>,
  admin: { name: string; email: string },
): Promise<void> {
  // Group cancelled occurrences per booker (a series belongs to one booker,
  // but we defensively partition by email in case the series spans bookers).
  const byBooker = new Map<string, { name: string; email: string; rows: typeof seriesBookings }>();
  for (const b of seriesBookings) {
    const key = b.bookedByEmail.toLowerCase();
    if (key === admin.email.toLowerCase()) continue;
    const existing = byBooker.get(key);
    if (existing) {
      existing.rows.push(b);
    } else {
      byBooker.set(key, { name: b.bookedByName, email: b.bookedByEmail, rows: [b] });
    }
  }

  for (const { name, email, rows } of byBooker.values()) {
    const sorted = [...rows].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    const title = sorted[0].title;
    const subject = `[Room Booking] Your recurring booking was cancelled — ${title}`;
    const lines: string[] = [
      `Hi ${name},`,
      "",
      `An administrator (${admin.name} <${admin.email}>) has cancelled ${sorted.length} upcoming occurrence${sorted.length === 1 ? "" : "s"} of your recurring booking "${title}".`,
      "",
      "Cancelled occurrences:",
    ];
    for (const b of sorted) {
      const roomName = roomMap.get(b.roomId)?.displayName ?? "Unknown Room";
      lines.push(`  ${roomName}: ${b.startAt.toISOString()} → ${b.endAt.toISOString()}`);
    }
    lines.push("");
    lines.push("If you have questions, please reply to this email or contact the administrator.");
    await sendNotificationEmail(name, email, subject, lines.join("\n"));
  }
}

function generateOccurrences(
  start: Date,
  end: Date,
  recurrence: { type: string; endDate?: Date; occurrenceCount?: number; daysOfWeek?: number[]; skipDates?: Array<string | Date> } | null | undefined,
): Array<{ start: Date; end: Date }> {
  if (!recurrence) return [{ start, end }];

  const duration = end.getTime() - start.getTime();
  const maxCount = recurrence.occurrenceCount ?? 104;
  const skipSet = new Set(
    (recurrence.skipDates ?? []).map((s: string | Date) =>
      typeof s === "string" ? s.slice(0, 10) : s.toISOString().slice(0, 10),
    ),
  );
  const dateKey = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  // Determine end boundary — either from endDate or a sentinel far in the future when using count-based
  const endDate = recurrence.endDate
    ? new Date(recurrence.endDate)
    : new Date(8640000000000000); // max JS date
  if (recurrence.endDate) endDate.setHours(23, 59, 59, 999);

  const occurrences: Array<{ start: Date; end: Date }> = [];

  if (recurrence.type === "daily") {
    let current = new Date(start);
    while (current <= endDate && occurrences.length < maxCount) {
      occurrences.push({ start: new Date(current), end: new Date(current.getTime() + duration) });
      current = new Date(current.getTime() + 24 * 60 * 60 * 1000);
    }
  } else if (recurrence.type === "weekly") {
    let current = new Date(start);
    while (current <= endDate && occurrences.length < maxCount) {
      occurrences.push({ start: new Date(current), end: new Date(current.getTime() + duration) });
      current = new Date(current.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
  } else if (recurrence.type === "custom") {
    const days = recurrence.daysOfWeek ?? [];
    let current = new Date(start);
    while (current <= endDate && occurrences.length < maxCount) {
      if (days.includes(current.getDay())) {
        occurrences.push({ start: new Date(current), end: new Date(current.getTime() + duration) });
      }
      current = new Date(current.getTime() + 24 * 60 * 60 * 1000);
    }
  }

  if (skipSet.size === 0) return occurrences;
  return occurrences.filter(o => !skipSet.has(dateKey(o.start)));
}

// GET /bookings — User's own bookings
router.get("/bookings", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user!;

  const userBookings = await db.select().from(bookingsTable).where(
    eq(bookingsTable.bookedByEmail, user.email),
  ).orderBy(desc(bookingsTable.startAt));

  const roomIds = [...new Set(userBookings.map(b => b.roomId))];
  const rooms = roomIds.length > 0
    ? await db.select().from(roomsTable).where(inArray(roomsTable.id, roomIds))
    : [];

  const roomMap = new Map(rooms.map(r => [r.id, r.displayName]));
  const attendeesMap = await loadAttendeesMap(userBookings.map(b => b.id));

  const result = userBookings.map(b => formatBooking(b, roomMap.get(b.roomId) ?? "Unknown Room", attendeesMap.get(b.id) ?? []));
  res.json(ListBookingsResponse.parse(result));
});

// GET /bookings/upcoming — Upcoming bookings for the user (must be before /:id)
router.get("/bookings/upcoming", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user!;
  const now = new Date();
  const weekLater = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const upcoming = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.bookedByEmail, user.email),
      eq(bookingsTable.status, "confirmed"),
      gte(bookingsTable.startAt, now),
      lte(bookingsTable.startAt, weekLater),
    ),
  ).orderBy(bookingsTable.startAt);

  const roomIds = [...new Set(upcoming.map(b => b.roomId))];
  const rooms = roomIds.length > 0
    ? await db.select().from(roomsTable).where(inArray(roomsTable.id, roomIds))
    : [];

  const roomMap = new Map(rooms.map(r => [r.id, r.displayName]));
  const attendeesMap = await loadAttendeesMap(upcoming.map(b => b.id));
  const result = upcoming.map(b => formatBooking(b, roomMap.get(b.roomId) ?? "Unknown Room", attendeesMap.get(b.id) ?? []));
  res.json(ListUpcomingBookingsResponse.parse(result));
});

// GET /bookings/day?date=YYYY-MM-DD — all confirmed bookings overlapping the given
// Eastern-Time day across every room. Powers the reception/janitorial schedule board.
router.get("/bookings/day", requireAuth, async (req, res): Promise<void> => {
  const dateStr = typeof req.query.date === "string" ? req.query.date : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  // Reject malformed strings AND impossible calendar dates (e.g. 2026-02-30).
  const dateValid =
    m != null &&
    (() => {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const probe = new Date(Date.UTC(y, mo - 1, d));
      return (
        probe.getUTCFullYear() === y &&
        probe.getUTCMonth() === mo - 1 &&
        probe.getUTCDate() === d
      );
    })();
  if (!dateValid) {
    res.status(400).json({ error: "A valid date (YYYY-MM-DD) query parameter is required." });
    return;
  }

  // Half-open day window in Eastern Time: [dayStart, nextDayStart).
  const nextDayStr = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1))
    .toISOString()
    .slice(0, 10);
  const dayStart = fromZonedTime(`${dateStr}T00:00:00`, APP_TIMEZONE);
  const nextDayStart = fromZonedTime(`${nextDayStr}T00:00:00`, APP_TIMEZONE);

  // A booking belongs to the day if it overlaps the window: start < nextDayStart AND end > dayStart.
  const dayBookings = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.status, "confirmed"),
      lt(bookingsTable.startAt, nextDayStart),
      gt(bookingsTable.endAt, dayStart),
    ),
  ).orderBy(bookingsTable.startAt);

  const roomIds = [...new Set(dayBookings.map(b => b.roomId))];
  const rooms = roomIds.length > 0
    ? await db.select().from(roomsTable).where(inArray(roomsTable.id, roomIds))
    : [];
  const roomMap = new Map(rooms.map(r => [r.id, r.displayName]));
  const attendeesMap = await loadAttendeesMap(dayBookings.map(b => b.id));
  const result = dayBookings.map(b => formatBooking(b, roomMap.get(b.roomId) ?? "Unknown Room", attendeesMap.get(b.id) ?? []));
  res.json(ListDayBookingsResponse.parse(result));
});

// POST /bookings — Create a booking (supports recurrence and multi-room)
router.post("/bookings", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user!;
  const parsed = CreateBookingBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { roomId, startAt, endAt, title, seatsNeeded, setupConfig, beverageFoodTables, equipment, refreshments, notes, recurrence, additionalRoomIds } = parsed.data;
  const attendees = normalizeAttendees(parsed.data.attendees, user.email);

  const start = new Date(startAt);
  const end = new Date(endAt);

  if (start >= end) {
    res.status(400).json({ error: "Start time must be before end time" });
    return;
  }

  const durationMs = end.getTime() - start.getTime();
  const durationMinutes = durationMs / 60000;

  // Generate all time slot occurrences
  const occurrences = generateOccurrences(start, end, recurrence ?? null);
  if (occurrences.length === 0) {
    res.status(400).json({ error: "Recurrence rule produced no valid occurrences." });
    return;
  }
  if (occurrences.length > 104) {
    res.status(400).json({ error: "Recurring series cannot exceed 104 occurrences. Please shorten the end date." });
    return;
  }

  // Determine all rooms to book
  const allRoomIds = [roomId, ...(additionalRoomIds ?? [])];
  const uniqueRoomIds = [...new Set(allRoomIds)];

  // Load global settings and all requested rooms in parallel
  const [settingsRows, rooms] = await Promise.all([
    db.select().from(settingsTable).limit(1),
    db.select().from(roomsTable).where(
      and(inArray(roomsTable.id, uniqueRoomIds), eq(roomsTable.active, true)),
    ),
  ]);

  if (rooms.length !== uniqueRoomIds.length) {
    const foundIds = rooms.map(r => r.id);
    const missing = uniqueRoomIds.filter(id => !foundIds.includes(id));
    res.status(404).json({ error: `Room(s) not found or inactive: ${missing.join(", ")}` });
    return;
  }

  // Guests (non-tenant, non-admin users) may only book rooms flagged as guest-bookable.
  if (!user.isTenantUser && !user.isAdmin) {
    const blocked = rooms.find(r => !r.guestBookable);
    if (blocked) {
      res.status(403).json({ error: `Room "${blocked.displayName}" is not available to guests.` });
      return;
    }
  }

  const settings = settingsRows[0];

  // Validate booking duration and booking window against all occurrences
  for (const occ of occurrences) {
    if (settings?.bookingWindowDays) {
      const maxStart = new Date(Date.now() + settings.bookingWindowDays * 24 * 60 * 60 * 1000);
      if (occ.start > maxStart) {
        res.status(400).json({
          error: `Bookings can only be made up to ${settings.bookingWindowDays} days in advance. Recurrence end date is too far out.`,
        });
        return;
      }
    }
  }

  if (settings?.minBookingMinutes && durationMinutes < settings.minBookingMinutes) {
    res.status(400).json({ error: `Minimum booking duration is ${settings.minBookingMinutes} minutes` });
    return;
  }
  if (settings?.maxBookingMinutes && durationMinutes > settings.maxBookingMinutes) {
    res.status(400).json({ error: `Maximum booking duration is ${settings.maxBookingMinutes} minutes` });
    return;
  }

  // Capacity comes from the selected setup shape (admin-configurable), not the
  // Microsoft-synced room capacity. Fall back to room capacity if the shape is
  // unknown (e.g. a legacy value no longer in the catalog).
  const shapeCapacity = await getShapeCapacity(setupConfig);
  if (shapeCapacity !== null) {
    if (seatsNeeded > shapeCapacity) {
      res.status(400).json({ error: `The selected setup holds up to ${shapeCapacity} seats.` });
      return;
    }
  } else {
    for (const room of rooms) {
      if (seatsNeeded > room.capacity) {
        res.status(400).json({ error: `Room "${room.displayName}" capacity is ${room.capacity} seats` });
        return;
      }
    }
  }

  const resolvedEquipment = await resolveEquipment(equipment);
  const resolvedRefreshments = await resolveRefreshments(refreshments);

  // Check local DB conflicts for each room × occurrence
  const existingBookings = await db.select().from(bookingsTable).where(
    and(
      inArray(bookingsTable.roomId, uniqueRoomIds),
      eq(bookingsTable.status, "confirmed"),
    ),
  );

  const roomMap = new Map(rooms.map(r => [r.id, r]));

  for (const room of rooms) {
    const effectiveBufferMinutes =
      room.bufferMinutes > 0
        ? room.bufferMinutes
        : (settings?.defaultBufferMinutes ?? 0);
    const bufferMs = effectiveBufferMinutes * 60 * 1000;

    const roomBookings = existingBookings.filter(b => b.roomId === room.id);

    for (const occ of occurrences) {
      for (const existing of roomBookings) {
        const existingStart = new Date(existing.startAt);
        const existingEnd = new Date(new Date(existing.endAt).getTime() + bufferMs);
        const newEndWithBuffer = new Date(occ.end.getTime() + bufferMs);

        if (occ.start < existingEnd && newEndWithBuffer > existingStart) {
          res.status(409).json({
            error: `Time slot on ${occ.start.toISOString().slice(0, 10)} conflicts with an existing booking for "${room.displayName}".`,
          });
          return;
        }
      }
    }
  }

  // Generate a shared group ID when creating multiple linked bookings
  const isMultiple = occurrences.length > 1 || uniqueRoomIds.length > 1;
  const recurringGroupId = isMultiple ? randomUUID() : null;

  // Persist the original recurrence rule so future series edits can reproduce
  // the cadence exactly (rather than inferring it from surviving occurrences).
  const storedRecurrenceRule: StoredRecurrenceRule | null =
    recurrence && occurrences.length > 1
      ? {
          type: recurrence.type,
          ...(recurrence.daysOfWeek !== undefined ? { daysOfWeek: recurrence.daysOfWeek } : {}),
          ...(recurrence.endDate !== undefined
            ? { endDate: new Date(recurrence.endDate).toISOString() }
            : {}),
        }
      : null;

  const graphEnabled = isGraphConfigured();
  const eventBody = `Booked via Room Booking system.\nSetup: ${setupConfig}\nSeats needed: ${seatsNeeded}${notes ? `\nNotes: ${notes}` : ""}`;

  // Phase 1: verify availability against the room calendars before persisting
  // anything. We abort cleanly on conflicts or fetch failures without having
  // created any Microsoft 365 events.
  if (graphEnabled) {
    for (let ri = 0; ri < rooms.length; ri++) {
      const room = rooms[ri];
      const effectiveBufferMinutes =
        room.bufferMinutes > 0 ? room.bufferMinutes : (settings?.defaultBufferMinutes ?? 0);
      const bufferMs = effectiveBufferMinutes * 60 * 1000;

      for (let oi = 0; oi < occurrences.length; oi++) {
        const occ = occurrences[oi];
        const bufferQueryStart = new Date(occ.start.getTime() - bufferMs);
        const bufferQueryEnd = new Date(occ.end.getTime() + bufferMs);

        let calendarEvents;
        try {
          calendarEvents = await getRoomCalendarEvents(
            room.mailboxAddress,
            bufferQueryStart.toISOString(),
            bufferQueryEnd.toISOString(),
          );
        } catch {
          res.status(503).json({
            error: "Unable to verify room calendar availability with Microsoft 365. Please try again shortly.",
          });
          return;
        }

        const graphConflict = calendarEvents.some((ev) => {
          const evStart = new Date(ev.start.dateTime.endsWith("Z") ? ev.start.dateTime : ev.start.dateTime + "Z");
          const evEnd = new Date(ev.end.dateTime.endsWith("Z") ? ev.end.dateTime : ev.end.dateTime + "Z");
          const evEndWithBuffer = new Date(evEnd.getTime() + bufferMs);
          const newEndWithBuffer = new Date(occ.end.getTime() + bufferMs);
          return occ.start < evEndWithBuffer && newEndWithBuffer > evStart;
        });

        if (graphConflict) {
          res.status(409).json({
            error: `Time slot on ${occ.start.toISOString().slice(0, 10)} conflicts with an existing event in "${room.displayName}"'s Microsoft 365 calendar.`,
          });
          return;
        }
      }
    }
  }

  // Phase 2: persist all bookings with m365EventId=null. We attempt the
  // Microsoft 365 creates next; any transient failures are queued for the
  // retry worker, which will populate m365EventId when it succeeds.
  const insertValues = rooms.flatMap((room, _ri) =>
    occurrences.map((occ, _oi) => ({
      roomId: room.id,
      bookedByName: user.name,
      bookedByEmail: user.email,
      isTenantUser: user.isTenantUser,
      userId: user.isTenantUser ? null : Number(user.id),
      title,
      startAt: occ.start,
      endAt: occ.end,
      seatsNeeded,
      setupConfig,
      beverageFoodTables: beverageFoodTables ?? 0,
      equipment: resolvedEquipment,
      refreshments: resolvedRefreshments,
      notes: notes ?? null,
      status: "confirmed" as const,
      m365EventId: null as string | null,
      recurringGroupId,
      recurrenceRule: storedRecurrenceRule,
    })),
  );

  const createdBookings = await db.insert(bookingsTable).values(insertValues).returning();

  // Persist attendees for every newly-created booking (one row per booking × attendee).
  if (attendees.length > 0 && createdBookings.length > 0) {
    const attendeeRows = createdBookings.flatMap((b) =>
      attendees.map((a) => ({
        bookingId: b.id,
        email: a.email,
        displayName: a.displayName,
        type: a.type,
      })),
    );
    await db.insert(bookingAttendeesTable).values(attendeeRows);
  }

  // Phase 3: attempt Microsoft 365 event creation for each new booking. On
  // success, persist the event ID. On failure, queue a create retry with the
  // bookingId so the worker can write back m365EventId when it eventually
  // succeeds — without 502-ing the user.
  if (graphEnabled) {
    for (let ri = 0; ri < rooms.length; ri++) {
      const room = rooms[ri];
      for (let oi = 0; oi < occurrences.length; oi++) {
        const occ = occurrences[oi];
        const booking = createdBookings[ri * occurrences.length + oi];
        try {
          const eventId = await createRoomEvent(
            room.mailboxAddress,
            title,
            occ.start.toISOString(),
            occ.end.toISOString(),
            user.name,
            user.email,
            eventBody,
            attendees,
          );
          if (eventId) {
            await db
              .update(bookingsTable)
              .set({ m365EventId: eventId })
              .where(eq(bookingsTable.id, booking.id));
            booking.m365EventId = eventId;
          } else {
            await logGraphFailureWithRetry(
              "create",
              room.id,
              booking.id,
              `Failed to create Microsoft 365 calendar event for room "${room.displayName}" (${room.mailboxAddress}). Booking "${title}" by ${user.email} on ${occ.start.toISOString()}. Queued for automatic retry.`,
              {
                type: "create",
                mailboxAddress: room.mailboxAddress,
                subject: title,
                startDateTime: occ.start.toISOString(),
                endDateTime: occ.end.toISOString(),
                organizerName: user.name,
                organizerEmail: user.email,
                body: eventBody,
                extraAttendees: attendees,
              },
            );
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          await logGraphFailureWithRetry(
            "create",
            room.id,
            booking.id,
            `Failed to create Microsoft 365 calendar event for room "${room.displayName}" (${room.mailboxAddress}). Booking "${title}" by ${user.email} on ${occ.start.toISOString()}. Error: ${errMsg}. Queued for automatic retry.`,
            {
              type: "create",
              mailboxAddress: room.mailboxAddress,
              subject: title,
              startDateTime: occ.start.toISOString(),
              endDateTime: occ.end.toISOString(),
              organizerName: user.name,
              organizerEmail: user.email,
              body: eventBody,
              extraAttendees: attendees,
            },
          );
        }
      }
    }
  }

  // Send admin notifications for the first booking (fire-and-forget)
  if (createdBookings[0]) {
    const primaryRoom = roomMap.get(createdBookings[0].roomId);
    if (primaryRoom) {
      sendBookingNotifications(createdBookings[0], primaryRoom.displayName, "created").catch(() => {});
    }
  }

  const firstBooking = createdBookings[0];
  const firstRoom = roomMap.get(firstBooking.roomId);
  const result = formatBooking(firstBooking, firstRoom?.displayName ?? "Unknown Room", attendees);

  req.log.info(
    { bookingId: firstBooking.id, roomIds: uniqueRoomIds, occurrences: occurrences.length, recurringGroupId },
    "Booking(s) created",
  );
  res.status(201).json(GetBookingResponse.parse(result));
});

// PATCH /bookings/:id — Edit a single booking
router.patch("/bookings/:id", requireAuth, async (req, res): Promise<void> => {
  const params = GetBookingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateBookingBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const user = (req as AuthRequest).user!;
  const [booking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, params.data.id)).limit(1);

  if (!booking) {
    res.status(404).json({ error: "Booking not found" });
    return;
  }

  if (booking.bookedByEmail !== user.email && !user.isAdmin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  if (
    body.data.extendOccurrences !== undefined ||
    body.data.newEndDate !== undefined ||
    body.data.recurrence !== undefined
  ) {
    res.status(400).json({
      error: "extendOccurrences, newEndDate, and recurrence are only valid on PATCH /bookings/:id/series.",
    });
    return;
  }

  const { startAt: newStartAtRaw, endAt: newEndAtRaw, roomId: newRoomIdRaw } = body.data;
  if ((newStartAtRaw === undefined) !== (newEndAtRaw === undefined)) {
    res.status(400).json({ error: "startAt and endAt must be provided together." });
    return;
  }

  const newStartAt = newStartAtRaw ? new Date(newStartAtRaw) : null;
  const newEndAt = newEndAtRaw ? new Date(newEndAtRaw) : null;
  const effectiveStart = newStartAt ?? booking.startAt;
  const effectiveEnd = newEndAt ?? booking.endAt;
  const effectiveRoomId = newRoomIdRaw ?? booking.roomId;
  const effectiveSeats = body.data.seatsNeeded ?? booking.seatsNeeded;

  const timeChanged = newStartAt !== null || newEndAt !== null;
  const roomChanged = newRoomIdRaw !== undefined && newRoomIdRaw !== booking.roomId;

  if (timeChanged && effectiveStart >= effectiveEnd) {
    res.status(400).json({ error: "Start time must be before end time." });
    return;
  }

  // Validate target room exists and is active (when room changed) and capacity fits
  let targetRoom: typeof roomsTable.$inferSelect | undefined;
  if (roomChanged) {
    const [r] = await db.select().from(roomsTable).where(
      and(eq(roomsTable.id, effectiveRoomId), eq(roomsTable.active, true)),
    ).limit(1);
    if (!r) {
      res.status(404).json({ error: "Target room not found or inactive." });
      return;
    }
    targetRoom = r;
  } else {
    const [r] = await db.select().from(roomsTable).where(eq(roomsTable.id, effectiveRoomId)).limit(1);
    targetRoom = r;
  }

  // Guests may not move a booking into — or reschedule it within — a room that is
  // not guest-bookable (covers both room changes and in-place reschedules of a
  // room that was toggled off after the original booking).
  if (
    !user.isTenantUser && !user.isAdmin &&
    (roomChanged || timeChanged) &&
    targetRoom && !targetRoom.guestBookable
  ) {
    res.status(403).json({ error: `Room "${targetRoom.displayName}" is not available to guests.` });
    return;
  }

  // Capacity is driven by the selected setup shape (admin-configurable), with
  // the Microsoft-synced room capacity used only as a fallback.
  const effectiveSetupConfigForCap = body.data.setupConfig ?? booking.setupConfig;
  const patchShapeCapacity = await getShapeCapacity(effectiveSetupConfigForCap);
  if (patchShapeCapacity !== null) {
    if (effectiveSeats > patchShapeCapacity) {
      res.status(400).json({ error: `The selected setup holds up to ${patchShapeCapacity} seats.` });
      return;
    }
  } else if (targetRoom && effectiveSeats > targetRoom.capacity) {
    res.status(400).json({ error: `Room "${targetRoom.displayName}" capacity is ${targetRoom.capacity} seats.` });
    return;
  }

  // Validate against global settings when time changed
  if (timeChanged) {
    const [settings] = await db.select().from(settingsTable).limit(1);
    const durationMinutes = (effectiveEnd.getTime() - effectiveStart.getTime()) / 60000;
    if (settings?.minBookingMinutes && durationMinutes < settings.minBookingMinutes) {
      res.status(400).json({ error: `Minimum booking duration is ${settings.minBookingMinutes} minutes.` });
      return;
    }
    if (settings?.maxBookingMinutes && durationMinutes > settings.maxBookingMinutes) {
      res.status(400).json({ error: `Maximum booking duration is ${settings.maxBookingMinutes} minutes.` });
      return;
    }
    if (settings?.bookingWindowDays) {
      const maxStart = new Date(Date.now() + settings.bookingWindowDays * 24 * 60 * 60 * 1000);
      if (effectiveStart > maxStart) {
        res.status(400).json({
          error: `Bookings can only be made up to ${settings.bookingWindowDays} days in advance.`,
        });
        return;
      }
    }

    // Conflict check against target room (exclude this booking)
    const effectiveBufferMinutes =
      (targetRoom && targetRoom.bufferMinutes > 0)
        ? targetRoom.bufferMinutes
        : (settings?.defaultBufferMinutes ?? 0);
    const bufferMs = effectiveBufferMinutes * 60 * 1000;

    const existing = await db.select().from(bookingsTable).where(
      and(
        eq(bookingsTable.roomId, effectiveRoomId),
        eq(bookingsTable.status, "confirmed"),
      ),
    );

    for (const ex of existing) {
      if (ex.id === booking.id) continue;
      const exEnd = new Date(ex.endAt.getTime() + bufferMs);
      const newEndWithBuffer = new Date(effectiveEnd.getTime() + bufferMs);
      if (effectiveStart < exEnd && newEndWithBuffer > ex.startAt) {
        res.status(409).json({
          error: `Time slot conflicts with an existing booking for "${targetRoom?.displayName ?? "the selected room"}".`,
        });
        return;
      }
    }

    // Check the room's Microsoft 365 calendar for conflicts, excluding this booking's own event
    if (targetRoom && isGraphConfigured()) {
      const bufferQueryStart = new Date(effectiveStart.getTime() - bufferMs);
      const bufferQueryEnd = new Date(effectiveEnd.getTime() + bufferMs);
      let calendarEvents;
      try {
        calendarEvents = await getRoomCalendarEvents(
          targetRoom.mailboxAddress,
          bufferQueryStart.toISOString(),
          bufferQueryEnd.toISOString(),
        );
      } catch {
        res.status(503).json({
          error: "Unable to verify room calendar availability with Microsoft 365. Please try again shortly.",
        });
        return;
      }

      const ownEventId = !roomChanged ? booking.m365EventId : null;
      const graphConflict = calendarEvents.some((ev) => {
        if (ownEventId && ev.id === ownEventId) return false;
        const evStart = new Date(ev.start.dateTime.endsWith("Z") ? ev.start.dateTime : ev.start.dateTime + "Z");
        const evEnd = new Date(ev.end.dateTime.endsWith("Z") ? ev.end.dateTime : ev.end.dateTime + "Z");
        const evEndWithBuffer = new Date(evEnd.getTime() + bufferMs);
        const newEndWithBuffer = new Date(effectiveEnd.getTime() + bufferMs);
        return effectiveStart < evEndWithBuffer && newEndWithBuffer > evStart;
      });

      if (graphConflict) {
        res.status(409).json({
          error: `Time slot conflicts with an existing event in "${targetRoom.displayName}"'s Microsoft 365 calendar.`,
        });
        return;
      }
    }
  } else if (roomChanged) {
    // Room changed but time did not — still check conflicts against target room
    const [settings] = await db.select().from(settingsTable).limit(1);
    const effectiveBufferMinutes =
      (targetRoom && targetRoom.bufferMinutes > 0)
        ? targetRoom.bufferMinutes
        : (settings?.defaultBufferMinutes ?? 0);
    const bufferMs = effectiveBufferMinutes * 60 * 1000;

    const existing = await db.select().from(bookingsTable).where(
      and(
        eq(bookingsTable.roomId, effectiveRoomId),
        eq(bookingsTable.status, "confirmed"),
      ),
    );
    for (const ex of existing) {
      if (ex.id === booking.id) continue;
      const exEnd = new Date(ex.endAt.getTime() + bufferMs);
      const newEndWithBuffer = new Date(effectiveEnd.getTime() + bufferMs);
      if (effectiveStart < exEnd && newEndWithBuffer > ex.startAt) {
        res.status(409).json({
          error: `Time slot conflicts with an existing booking for "${targetRoom?.displayName ?? "the selected room"}".`,
        });
        return;
      }
    }

    // Also check the target room's Microsoft 365 calendar for conflicts.
    // Since the room changed, the booking's own existing event is on the OLD
    // room's mailbox, so no event should be excluded from the new room's check.
    if (targetRoom && isGraphConfigured()) {
      const bufferQueryStart = new Date(effectiveStart.getTime() - bufferMs);
      const bufferQueryEnd = new Date(effectiveEnd.getTime() + bufferMs);
      let calendarEvents;
      try {
        calendarEvents = await getRoomCalendarEvents(
          targetRoom.mailboxAddress,
          bufferQueryStart.toISOString(),
          bufferQueryEnd.toISOString(),
        );
      } catch {
        res.status(503).json({
          error: "Unable to verify room calendar availability with Microsoft 365. Please try again shortly.",
        });
        return;
      }

      const graphConflict = calendarEvents.some((ev) => {
        const evStart = new Date(ev.start.dateTime.endsWith("Z") ? ev.start.dateTime : ev.start.dateTime + "Z");
        const evEnd = new Date(ev.end.dateTime.endsWith("Z") ? ev.end.dateTime : ev.end.dateTime + "Z");
        const evEndWithBuffer = new Date(evEnd.getTime() + bufferMs);
        const newEndWithBuffer = new Date(effectiveEnd.getTime() + bufferMs);
        return effectiveStart < evEndWithBuffer && newEndWithBuffer > evStart;
      });

      if (graphConflict) {
        res.status(409).json({
          error: `Time slot conflicts with an existing event in "${targetRoom.displayName}"'s Microsoft 365 calendar.`,
        });
        return;
      }
    }
  }

  const updates: Partial<typeof bookingsTable.$inferInsert> = {};
  if (body.data.title !== undefined) updates.title = body.data.title;
  if (body.data.seatsNeeded !== undefined) updates.seatsNeeded = body.data.seatsNeeded;
  if (body.data.setupConfig !== undefined) updates.setupConfig = body.data.setupConfig;
  if (body.data.beverageFoodTables !== undefined) updates.beverageFoodTables = body.data.beverageFoodTables;
  if (body.data.equipment !== undefined) updates.equipment = await resolveEquipment(body.data.equipment);
  if (body.data.refreshments !== undefined) updates.refreshments = await resolveRefreshments(body.data.refreshments);
  if ("notes" in body.data) updates.notes = body.data.notes ?? null;
  if (newStartAt) updates.startAt = newStartAt;
  if (newEndAt) updates.endAt = newEndAt;
  if (roomChanged) updates.roomId = effectiveRoomId;

  // Resolve effective attendees once, up-front. The same list is used by both
  // the room-change Graph create AND the (later) attendees-replacement Graph
  // PATCH, so we ensure they agree.
  const attendeesChanged = body.data.attendees !== undefined;
  const effectiveAttendees: AttendeeOut[] = attendeesChanged
    ? normalizeAttendees(body.data.attendees, booking.bookedByEmail)
    : ((await loadAttendeesMap([booking.id])).get(booking.id) ?? []);
  const existingAttendeesForMove = effectiveAttendees;

  // When the room changes and Graph is configured, move the calendar event:
  // create a fresh event on the NEW room's mailbox, then delete the old one.
  // Both Graph operations happen BEFORE the DB write so failures roll back
  // cleanly (no DB drift, no orphaned events).
  let oldRoomForMove: typeof roomsTable.$inferSelect | undefined;
  if (roomChanged && targetRoom && isGraphConfigured()) {
    const [r] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);
    oldRoomForMove = r;

    // Only attempt the move when there's an existing event to migrate, OR when
    // Graph is configured (so the new room should get an event regardless).
    const effectiveTitle = body.data.title ?? booking.title;
    const effectiveSetupConfig = body.data.setupConfig ?? booking.setupConfig;
    const effectiveSeats2 = body.data.seatsNeeded ?? booking.seatsNeeded;
    const effectiveNotes = "notes" in body.data ? (body.data.notes ?? null) : booking.notes;
    const eventBody =
      `Booked via Room Booking system.\nSetup: ${effectiveSetupConfig}\nSeats needed: ${effectiveSeats2}` +
      `${effectiveNotes ? `\nNotes: ${effectiveNotes}` : ""}`;

    // Optimistic room change: attempt the new-event create and old-event
    // delete, but persist the room change regardless. Transient failures on
    // either side are queued for the retry worker — the user's room change
    // always takes effect immediately and only persistent failures escalate
    // to admins.
    let newEventId: string | null = null;
    let createErrorDetail = "";
    try {
      newEventId = await createRoomEvent(
        targetRoom.mailboxAddress,
        effectiveTitle,
        effectiveStart.toISOString(),
        effectiveEnd.toISOString(),
        booking.bookedByName,
        booking.bookedByEmail,
        eventBody,
        existingAttendeesForMove,
      );
    } catch (err) {
      newEventId = null;
      createErrorDetail = err instanceof Error ? err.message : String(err);
    }

    if (!newEventId) {
      const suffix = createErrorDetail ? ` Error: ${createErrorDetail}.` : "";
      await logGraphFailureWithRetry(
        "create",
        targetRoom.id,
        booking.id,
        `Failed to create Microsoft 365 event on new room "${targetRoom.displayName}" (${targetRoom.mailboxAddress}) during room change for booking "${booking.title}".${suffix} Queued for automatic retry.`,
        {
          type: "create",
          mailboxAddress: targetRoom.mailboxAddress,
          subject: effectiveTitle,
          startDateTime: effectiveStart.toISOString(),
          endDateTime: effectiveEnd.toISOString(),
          organizerName: booking.bookedByName,
          organizerEmail: booking.bookedByEmail,
          body: eventBody,
          extraAttendees: existingAttendeesForMove,
        },
      );
    }

    if (booking.m365EventId && oldRoomForMove) {
      try {
        await deleteRoomEvent(oldRoomForMove.mailboxAddress, booking.m365EventId);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await logGraphFailureWithRetry(
          "delete",
          oldRoomForMove.id,
          booking.id,
          `Failed to delete old Microsoft 365 event ${booking.m365EventId} from "${oldRoomForMove.displayName}" during room change. Error: ${errMsg}. Queued for automatic retry.`,
          {
            type: "delete",
            mailboxAddress: oldRoomForMove.mailboxAddress,
            eventId: booking.m365EventId,
          },
        );
      }
    }

    updates.m365EventId = newEventId;
  }

  const [updated] = await db.update(bookingsTable).set(updates).where(eq(bookingsTable.id, booking.id)).returning();

  // Audit trail: record when an admin edits a booking they don't own.
  if (user.isAdmin && booking.bookedByEmail !== user.email) {
    const changes = diffBookingFields(booking, updates);
    if (changes.length > 0) {
      await recordBookingAudit(
        "single",
        [booking.id],
        booking.recurringGroupId,
        booking.bookedByEmail,
        { id: user.id, name: user.name, email: user.email },
        changes,
      );
    }
  }

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, updated.roomId)).limit(1);
  const roomName = room?.displayName ?? "Unknown Room";

  // Replace attendees in DB when provided.
  const newAttendees: AttendeeOut[] = effectiveAttendees;
  if (attendeesChanged) {
    await db.delete(bookingAttendeesTable).where(eq(bookingAttendeesTable.bookingId, booking.id));
    if (newAttendees.length > 0) {
      await db.insert(bookingAttendeesTable).values(
        newAttendees.map((a) => ({
          bookingId: booking.id,
          email: a.email,
          displayName: a.displayName,
          type: a.type,
        })),
      );
    }
  }

  // Sync Microsoft 365 calendar event when title, notes, time, or attendees changed.
  // Note: when the room changes, the existing event remains on the old room's calendar,
  // so we skip the time/title sync in that case to avoid PATCHing the wrong mailbox.
  const titleOrNotesChanged = body.data.title !== undefined || "notes" in body.data;
  const shouldSyncGraph = (titleOrNotesChanged || timeChanged || attendeesChanged) && !roomChanged;
  if (shouldSyncGraph && updated.m365EventId && room && isGraphConfigured()) {
    const eventBody =
      `Booked via Room Booking system.\nSetup: ${updated.setupConfig}\nSeats needed: ${updated.seatsNeeded}` +
      `${updated.notes ? `\nNotes: ${updated.notes}` : ""}` +
      `\n\nBooker: ${updated.bookedByName} <${updated.bookedByEmail}>`;

    const graphUpdates: {
      subject?: string;
      body?: string;
      startDateTime?: string;
      endDateTime?: string;
      attendees?: Array<{ organizerName: string; organizerEmail: string; extras: ExtraAttendee[] }>;
    } = {};
    if (titleOrNotesChanged) {
      graphUpdates.subject = updated.title;
      graphUpdates.body = eventBody;
    }
    if (timeChanged) {
      graphUpdates.startDateTime = updated.startAt.toISOString();
      graphUpdates.endDateTime = updated.endAt.toISOString();
    }
    if (attendeesChanged) {
      graphUpdates.attendees = [{
        organizerName: updated.bookedByName,
        organizerEmail: updated.bookedByEmail,
        extras: newAttendees,
      }];
    }

    const ok = await updateRoomEvent(room.mailboxAddress, updated.m365EventId, graphUpdates);
    if (!ok) {
      req.log.warn(
        { bookingId: updated.id, eventId: updated.m365EventId },
        "Booking updated in DB but Microsoft 365 event sync failed — queued for retry",
      );
      // Queue the failed sync for background retry. Admins are only emailed if
      // the retry worker exhausts all attempts.
      await logGraphFailureWithRetry(
        "update",
        room.id,
        updated.id,
        `Failed to sync Microsoft 365 event after booking edit. Booking "${updated.title}" in "${room.displayName}" (event ${updated.m365EventId}). Queued for automatic retry.`,
        {
          type: "update",
          mailboxAddress: room.mailboxAddress,
          eventId: updated.m365EventId,
          updates: graphUpdates,
        },
      );
    }
  }

  // Notify the booker when an admin reschedules their booking (time or room change).
  // Cosmetic-only edits (title, notes, seats, setup) do not trigger this email.
  const rescheduled = timeChanged || roomChanged;
  if (rescheduled && user.isAdmin && booking.bookedByEmail !== user.email) {
    let beforeRoomName = roomName;
    if (roomChanged) {
      const [oldRoom] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);
      beforeRoomName = oldRoom?.displayName ?? "Unknown Room";
    }
    sendBookingRescheduledNotification(
      booking,
      updated,
      beforeRoomName,
      roomName,
      { name: user.name, email: user.email },
    ).catch(() => {});
  }

  req.log.info({ bookingId: booking.id, userId: user.id }, "Booking updated");
  res.json(GetBookingResponse.parse(formatBooking(updated, roomName, newAttendees)));
});

// PATCH /bookings/:id/series — Edit all future occurrences of a recurring series
router.patch("/bookings/:id/series", requireAuth, async (req, res): Promise<void> => {
  const params = GetBookingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const body = UpdateBookingBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }

  const user = (req as AuthRequest).user!;
  const [booking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, params.data.id)).limit(1);

  if (!booking) {
    res.status(404).json({ error: "Booking not found" });
    return;
  }

  if (booking.bookedByEmail !== user.email && !user.isAdmin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  if (!booking.recurringGroupId) {
    res.status(404).json({ error: "This booking is not part of a recurring series." });
    return;
  }

  if (body.data.roomId !== undefined || body.data.startAt !== undefined || body.data.endAt !== undefined) {
    res.status(400).json({
      error: "roomId, startAt, and endAt can only be changed on a single occurrence via PATCH /bookings/:id.",
    });
    return;
  }

  const now = new Date();

  const seriesBookings = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
      eq(bookingsTable.status, "confirmed"),
      gte(bookingsTable.startAt, now),
    ),
  );

  if (seriesBookings.length === 0) {
    res.status(404).json({ error: "No future bookings found in this series." });
    return;
  }

  const updates: Partial<typeof bookingsTable.$inferInsert> = {};
  if (body.data.title !== undefined) updates.title = body.data.title;
  if (body.data.seatsNeeded !== undefined) updates.seatsNeeded = body.data.seatsNeeded;
  if (body.data.setupConfig !== undefined) updates.setupConfig = body.data.setupConfig;
  if (body.data.beverageFoodTables !== undefined) updates.beverageFoodTables = body.data.beverageFoodTables;
  if (body.data.equipment !== undefined) updates.equipment = await resolveEquipment(body.data.equipment);
  if (body.data.refreshments !== undefined) updates.refreshments = await resolveRefreshments(body.data.refreshments);
  if ("notes" in body.data) updates.notes = body.data.notes ?? null;

  // Capacity is driven by the selected setup shape (admin-configurable), with the
  // Microsoft-synced room capacity as a fallback. Validate the effective setup +
  // seats for the series before applying updates so a series edit cannot exceed
  // the shape's capacity. seatsNeeded/setupConfig are uniform across the series.
  if (body.data.seatsNeeded !== undefined || body.data.setupConfig !== undefined) {
    const effectiveSeriesSeats = body.data.seatsNeeded ?? booking.seatsNeeded;
    const effectiveSeriesSetup = body.data.setupConfig ?? booking.setupConfig;
    const seriesShapeCapacity = await getShapeCapacity(effectiveSeriesSetup);
    if (seriesShapeCapacity !== null) {
      if (effectiveSeriesSeats > seriesShapeCapacity) {
        res.status(400).json({ error: `The selected setup holds up to ${seriesShapeCapacity} seats.` });
        return;
      }
    } else {
      const [seriesRoom] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);
      if (seriesRoom && effectiveSeriesSeats > seriesRoom.capacity) {
        res.status(400).json({ error: `Room "${seriesRoom.displayName}" capacity is ${seriesRoom.capacity} seats.` });
        return;
      }
    }
  }

  const seriesIds = seriesBookings.map(b => b.id);
  const adminEditingOthers = user.isAdmin && booking.bookedByEmail !== user.email;

  // Resolve attendees once for the whole series so extension/cadence creates AND
  // the Graph PATCH on existing future events all use the same list.
  const seriesAttendeesChanged = body.data.attendees !== undefined;
  const seriesEffectiveAttendees: AttendeeOut[] = seriesAttendeesChanged
    ? normalizeAttendees(body.data.attendees, booking.bookedByEmail)
    : ((await loadAttendeesMap([booking.id])).get(booking.id) ?? []);

  if (seriesAttendeesChanged && seriesIds.length > 0) {
    // Replace attendee rows for every future booking in the series.
    await db.delete(bookingAttendeesTable).where(inArray(bookingAttendeesTable.bookingId, seriesIds));
    if (seriesEffectiveAttendees.length > 0) {
      const rows = seriesIds.flatMap((bid) =>
        seriesEffectiveAttendees.map((a) => ({
          bookingId: bid,
          email: a.email,
          displayName: a.displayName,
          type: a.type,
        })),
      );
      await db.insert(bookingAttendeesTable).values(rows);
    }
  }

  if (Object.keys(updates).length > 0) {
    await db.update(bookingsTable).set(updates).where(inArray(bookingsTable.id, seriesIds));

    // Audit trail: per-booking before/after so divergent occurrences are recorded accurately.
    if (adminEditingOthers) {
      for (const b of seriesBookings) {
        const perBookingChanges = diffBookingFields(b, updates);
        if (perBookingChanges.length > 0) {
          await recordBookingAudit(
            "series",
            [b.id],
            booking.recurringGroupId,
            booking.bookedByEmail,
            { id: user.id, name: user.name, email: user.email },
            perBookingChanges,
          );
        }
      }
    }
  }

  // ─── End-condition change (extend / shorten the series) ────────────────────
  const { extendOccurrences, newEndDate } = body.data;
  if (extendOccurrences !== undefined && newEndDate !== undefined) {
    res.status(400).json({ error: "Provide either extendOccurrences or newEndDate, not both." });
    return;
  }

  let extensionWarning: string | null = null;
  const shortenedOccurrences: Array<{ id: number; startAt: string; endAt: string; roomId: number }> = [];
  const addedOccurrences: Array<{ id: number; startAt: string; endAt: string; roomId: number }> = [];
  if (extendOccurrences !== undefined || newEndDate !== undefined) {
    // Load ALL bookings in the series (past + future) to derive cadence
    const allSeriesBookings = await db.select().from(bookingsTable).where(
      and(
        eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
        eq(bookingsTable.status, "confirmed"),
      ),
    );

    const newEndBoundary = newEndDate ? new Date(newEndDate) : null;
    if (newEndBoundary) newEndBoundary.setHours(23, 59, 59, 999);

    // ─── Shorten: cancel future occurrences past newEndDate ──────────────────
    if (newEndBoundary) {
      const toCancel = allSeriesBookings.filter(
        b => b.startAt > now && b.startAt > newEndBoundary,
      );
      if (toCancel.length > 0) {
        const cancelRoomIds = [...new Set(toCancel.map(b => b.roomId))];
        const cancelRooms = await db.select().from(roomsTable).where(inArray(roomsTable.id, cancelRoomIds));
        const cancelRoomMap = new Map(cancelRooms.map(r => [r.id, r]));

        for (const b of toCancel) {
          shortenedOccurrences.push({
            id: b.id,
            startAt: b.startAt.toISOString(),
            endAt: b.endAt.toISOString(),
            roomId: b.roomId,
          });
        }
        // Delete DB rows first so the series is shortened in our system
        // immediately; queue any Microsoft 365 delete failures for the retry
        // worker to heal in the background.
        await db.delete(bookingsTable).where(inArray(bookingsTable.id, toCancel.map(b => b.id)));

        for (const b of toCancel) {
          if (b.m365EventId && isGraphConfigured()) {
            const r = cancelRoomMap.get(b.roomId);
            if (r) {
              try {
                await deleteRoomEvent(r.mailboxAddress, b.m365EventId);
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                await logGraphFailureWithRetry(
                  "delete",
                  r.id,
                  b.id,
                  `Failed to delete Microsoft 365 event while shortening series. Booking "${b.title}" in "${r.displayName}" (event ${b.m365EventId}). Error: ${errMsg}. Queued for automatic retry.`,
                  { type: "delete", mailboxAddress: r.mailboxAddress, eventId: b.m365EventId },
                );
              }
            }
          }
        }
      }
    }

    // ─── Extend: derive cadence per room and add new occurrences ─────────────
    // Reload remaining bookings after any shortening above
    const remainingSeries = await db.select().from(bookingsTable).where(
      and(
        eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
        eq(bookingsTable.status, "confirmed"),
      ),
    );

    // Group by room
    const byRoom = new Map<number, typeof remainingSeries>();
    for (const b of remainingSeries) {
      const arr = byRoom.get(b.roomId) ?? [];
      arr.push(b);
      byRoom.set(b.roomId, arr);
    }

    const extensionRoomIds = [...byRoom.keys()];
    const extensionRooms = extensionRoomIds.length > 0
      ? await db.select().from(roomsTable).where(inArray(roomsTable.id, extensionRoomIds))
      : [];
    const extensionRoomMap = new Map(extensionRooms.map(r => [r.id, r]));

    // Guests may not add new occurrences in a room that is no longer guest-bookable
    // (e.g. the room was toggled off after the original series was created).
    if (!user.isTenantUser && !user.isAdmin) {
      const restricted = extensionRooms.find(r => !r.guestBookable);
      if (restricted) {
        res.status(403).json({ error: `Room "${restricted.displayName}" is not available to guests.` });
        return;
      }
    }

    const [settingsRows] = await Promise.all([
      db.select().from(settingsTable).limit(1),
    ]);
    const settings = settingsRows[0];
    const maxBookingDate = settings?.bookingWindowDays
      ? new Date(Date.now() + settings.bookingWindowDays * 24 * 60 * 60 * 1000)
      : null;

    type NewOcc = { roomId: number; start: Date; end: Date };
    const plannedPerRoom = new Map<number, NewOcc[]>();

    // Prefer the stored recurrence rule when available so cadence is exact.
    // Fallback to inferring weekday patterns from existing occurrences for
    // legacy series created before the rule was persisted.
    const storedRule: StoredRecurrenceRule | null = booking.recurrenceRule ?? null;

    for (const [roomId, bookings] of byRoom.entries()) {
      const sorted = [...bookings].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
      if (sorted.length === 0) continue;

      const lastOcc = sorted[sorted.length - 1];
      const planned: NewOcc[] = [];

      // Walk day-by-day starting from the day after the last occurrence
      const cursor = new Date(lastOcc.startAt);
      cursor.setHours(0, 0, 0, 0);
      cursor.setDate(cursor.getDate() + 1);

      const targetCount = extendOccurrences ?? Infinity;
      const safetyCap = 104;
      const remainingCap = Math.max(0, safetyCap - bookings.length);
      const walkLimitMs = cursor.getTime() + 2 * 365 * 24 * 60 * 60 * 1000;

      // Use the stored rule's daysOfWeek for custom, every-day for daily, or
      // the original anchor weekday for weekly. Otherwise infer from history.
      type Pat = { hours: number; minutes: number; durationMs: number };
      const weekdayPattern = new Map<number, Pat>();
      const refStart = sorted[0].startAt;
      const refPat: Pat = {
        hours: refStart.getHours(),
        minutes: refStart.getMinutes(),
        durationMs: sorted[0].endAt.getTime() - refStart.getTime(),
      };

      if (storedRule) {
        if (storedRule.type === "daily") {
          for (let d = 0; d < 7; d++) weekdayPattern.set(d, refPat);
        } else if (storedRule.type === "weekly") {
          weekdayPattern.set(refStart.getDay(), refPat);
        } else if (storedRule.type === "custom") {
          for (const d of storedRule.daysOfWeek ?? []) weekdayPattern.set(d, refPat);
        }
      } else {
        // Legacy fallback: infer weekday pattern from existing occurrences.
        for (const occ of sorted) {
          const wd = occ.startAt.getDay();
          if (!weekdayPattern.has(wd)) {
            weekdayPattern.set(wd, {
              hours: occ.startAt.getHours(),
              minutes: occ.startAt.getMinutes(),
              durationMs: occ.endAt.getTime() - occ.startAt.getTime(),
            });
          }
        }
      }

      while (
        planned.length < targetCount &&
        planned.length < remainingCap &&
        cursor.getTime() < walkLimitMs
      ) {
        if (newEndBoundary && cursor > newEndBoundary) break;

        const pat = weekdayPattern.get(cursor.getDay());
        if (pat) {
          const start = new Date(cursor);
          start.setHours(pat.hours, pat.minutes, 0, 0);
          const end = new Date(start.getTime() + pat.durationMs);

          // Booking-window check
          if (maxBookingDate && start > maxBookingDate) {
            extensionWarning = `Some new occurrences were skipped because they fell outside the ${settings?.bookingWindowDays}-day booking window.`;
            break;
          }

          planned.push({ roomId, start, end });
        }
        cursor.setDate(cursor.getDate() + 1);
      }

      if (planned.length > 0) plannedPerRoom.set(roomId, planned);
    }

    // Check local conflicts for planned occurrences
    if (plannedPerRoom.size > 0) {
      const plannedRoomIds = [...plannedPerRoom.keys()];
      const existingForCheck = await db.select().from(bookingsTable).where(
        and(
          inArray(bookingsTable.roomId, plannedRoomIds),
          eq(bookingsTable.status, "confirmed"),
        ),
      );

      for (const [roomId, planned] of plannedPerRoom.entries()) {
        const room = extensionRoomMap.get(roomId);
        if (!room) continue;
        const effectiveBufferMinutes =
          room.bufferMinutes > 0 ? room.bufferMinutes : (settings?.defaultBufferMinutes ?? 0);
        const bufferMs = effectiveBufferMinutes * 60 * 1000;

        const roomExisting = existingForCheck.filter(b => b.roomId === roomId);
        for (const occ of planned) {
          for (const ex of roomExisting) {
            const exEnd = new Date(ex.endAt.getTime() + bufferMs);
            const newEndWithBuffer = new Date(occ.end.getTime() + bufferMs);
            if (occ.start < exEnd && newEndWithBuffer > ex.startAt) {
              res.status(409).json({
                error: `Cannot extend series: new occurrence on ${occ.start.toISOString().slice(0, 10)} conflicts with an existing booking for "${room.displayName}".`,
              });
              return;
            }
          }
        }
      }

      const roomList = [...plannedPerRoom.keys()].map(id => extensionRoomMap.get(id)!).filter(Boolean);
      const plannedFlat: NewOcc[] = [...plannedPerRoom.entries()].flatMap(([, occs]) => occs);
      void roomList;

      const graphEnabled = isGraphConfigured();

      // Insert new bookings with m365EventId=null; we attempt Microsoft 365
      // creates next and queue any transient failures for the retry worker
      // to heal in the background.
      const insertValues = plannedFlat.map((occ) => ({
        bookedByName: booking.bookedByName,
        roomId: occ.roomId,
        bookedByEmail: booking.bookedByEmail,
        isTenantUser: booking.isTenantUser,
        userId: booking.userId,
        title: updates.title ?? booking.title,
        startAt: occ.start,
        endAt: occ.end,
        seatsNeeded: updates.seatsNeeded ?? booking.seatsNeeded,
        setupConfig: updates.setupConfig ?? booking.setupConfig,
        beverageFoodTables: updates.beverageFoodTables ?? booking.beverageFoodTables,
        equipment: updates.equipment ?? booking.equipment,
        refreshments: updates.refreshments ?? booking.refreshments,
        notes: "notes" in updates ? (updates.notes ?? null) : booking.notes,
        status: "confirmed" as const,
        m365EventId: null as string | null,
        recurringGroupId: booking.recurringGroupId,
        recurrenceRule: booking.recurrenceRule,
      }));
      if (insertValues.length > 0) {
        const inserted = await db.insert(bookingsTable).values(insertValues).returning();

        // Persist attendees for the newly added series occurrences so DB stays
        // consistent with the Graph events we create below.
        if (seriesEffectiveAttendees.length > 0) {
          const attendeeRows = inserted.flatMap((nb) =>
            seriesEffectiveAttendees.map((a) => ({
              bookingId: nb.id,
              email: a.email,
              displayName: a.displayName,
              type: a.type,
            })),
          );
          if (attendeeRows.length > 0) {
            await db.insert(bookingAttendeesTable).values(attendeeRows);
          }
        }

        if (graphEnabled) {
          for (let i = 0; i < plannedFlat.length; i++) {
            const occ = plannedFlat[i];
            const room = extensionRoomMap.get(occ.roomId);
            const newBooking = inserted[i];
            if (!room || !newBooking) continue;
            const eventBody =
              `Booked via Room Booking system.\nSetup: ${booking.setupConfig}\nSeats needed: ${booking.seatsNeeded}` +
              `${booking.notes ? `\nNotes: ${booking.notes}` : ""}` +
              `\n\nBooker: ${booking.bookedByName} <${booking.bookedByEmail}>`;
            const effectiveTitle = updates.title ?? booking.title;

            let eventId: string | null = null;
            let createErrorDetail = "";
            try {
              eventId = await createRoomEvent(
                room.mailboxAddress,
                effectiveTitle,
                occ.start.toISOString(),
                occ.end.toISOString(),
                booking.bookedByName,
                booking.bookedByEmail,
                eventBody,
                seriesEffectiveAttendees,
              );
            } catch (err) {
              eventId = null;
              createErrorDetail = err instanceof Error ? err.message : String(err);
            }

            if (eventId) {
              await db
                .update(bookingsTable)
                .set({ m365EventId: eventId })
                .where(eq(bookingsTable.id, newBooking.id));
              newBooking.m365EventId = eventId;
            } else {
              const suffix = createErrorDetail ? ` Error: ${createErrorDetail}.` : "";
              await logGraphFailureWithRetry(
                "create",
                room.id,
                newBooking.id,
                `Failed to create Microsoft 365 event while extending series "${booking.title}" in "${room.displayName}" on ${occ.start.toISOString()}.${suffix} Queued for automatic retry.`,
                {
                  type: "create",
                  mailboxAddress: room.mailboxAddress,
                  subject: effectiveTitle,
                  startDateTime: occ.start.toISOString(),
                  endDateTime: occ.end.toISOString(),
                  organizerName: booking.bookedByName,
                  organizerEmail: booking.bookedByEmail,
                  body: eventBody,
                  extraAttendees: seriesEffectiveAttendees,
                },
              );
            }
          }
        }

        for (const b of inserted) {
          addedOccurrences.push({
            id: b.id,
            startAt: b.startAt.toISOString(),
            endAt: b.endAt.toISOString(),
            roomId: b.roomId,
          });
        }
      }
    }
  }

  // ─── Recurrence-rule change (switch cadence / weekday set) ────────────────
  // When the caller supplies a new recurrence rule, diff it against the
  // currently-stored rule (or the implicit cadence inferred from existing
  // occurrences for legacy series) and:
  //   * cancel future occurrences whose weekday is no longer included
  //   * create new occurrences for newly-included weekdays within the series
  //     end boundary (storedRule.endDate, the just-applied newEndDate, or
  //     the latest existing future occurrence if neither is known)
  // Microsoft 365 events are kept in sync for both removals and additions.
  const newRule = body.data.recurrence;
  const cadenceRemovedOccurrences: Array<{ id: number; startAt: string; endAt: string; roomId: number }> = [];
  const cadenceAddedOccurrences: Array<{ id: number; startAt: string; endAt: string; roomId: number }> = [];
  let storedRuleBeforeRecurrenceChange: StoredRecurrenceRule | null = null;
  if (newRule !== undefined) {
    if (newRule.type === "custom" && (!newRule.daysOfWeek || newRule.daysOfWeek.length === 0)) {
      res.status(400).json({ error: "Custom recurrence requires at least one day of week." });
      return;
    }

    storedRuleBeforeRecurrenceChange = booking.recurrenceRule ?? null;

    // Snapshot of bookings in the series after any extend/shorten work above.
    const seriesAfterLengthChanges = await db.select().from(bookingsTable).where(
      and(
        eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
        eq(bookingsTable.status, "confirmed"),
      ),
    );
    const futureSeries = seriesAfterLengthChanges.filter(b => b.startAt > now);

    // Group future occurrences by room
    const futureByRoom = new Map<number, typeof futureSeries>();
    for (const b of futureSeries) {
      const arr = futureByRoom.get(b.roomId) ?? [];
      arr.push(b);
      futureByRoom.set(b.roomId, arr);
    }

    // Determine the series end boundary.
    let cadenceEndBoundary: Date | null = null;
    if (newEndDate !== undefined) {
      cadenceEndBoundary = new Date(newEndDate);
      cadenceEndBoundary.setHours(23, 59, 59, 999);
    } else if (storedRuleBeforeRecurrenceChange?.endDate) {
      cadenceEndBoundary = new Date(storedRuleBeforeRecurrenceChange.endDate);
      cadenceEndBoundary.setHours(23, 59, 59, 999);
    } else if (futureSeries.length > 0) {
      const maxMs = Math.max(...futureSeries.map(b => b.startAt.getTime()));
      cadenceEndBoundary = new Date(maxMs);
      cadenceEndBoundary.setHours(23, 59, 59, 999);
    }

    const cadenceRoomIds = [...futureByRoom.keys()];
    const cadenceRooms = cadenceRoomIds.length > 0
      ? await db.select().from(roomsTable).where(inArray(roomsTable.id, cadenceRoomIds))
      : [];
    const cadenceRoomMap = new Map(cadenceRooms.map(r => [r.id, r]));

    // Guests may not add new occurrences (via a cadence change) in a room that is
    // no longer guest-bookable.
    if (!user.isTenantUser && !user.isAdmin) {
      const restrictedCadenceRoom = cadenceRooms.find(r => !r.guestBookable);
      if (restrictedCadenceRoom) {
        res.status(403).json({ error: `Room "${restrictedCadenceRoom.displayName}" is not available to guests.` });
        return;
      }
    }

    const [cadenceSettingsRows] = await Promise.all([
      db.select().from(settingsTable).limit(1),
    ]);
    const cadenceSettings = cadenceSettingsRows[0];
    const cadenceMaxBookingDate = cadenceSettings?.bookingWindowDays
      ? new Date(Date.now() + cadenceSettings.bookingWindowDays * 24 * 60 * 60 * 1000)
      : null;

    const dateKey = (d: Date): string => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };

    type CancelTarget = { booking: typeof bookingsTable.$inferSelect };
    type AddTarget = { roomId: number; start: Date; end: Date };
    const toCancelAll: CancelTarget[] = [];
    const toAddAll: AddTarget[] = [];

    for (const [roomId, roomBookings] of futureByRoom.entries()) {
      const sorted = [...roomBookings].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
      if (sorted.length === 0) continue;

      // Resolve the new weekday set, using this room's anchor day for the
      // weekly case (which has no daysOfWeek field).
      const anchorWeekday = sorted[0].startAt.getDay();
      const newWeekdays = new Set<number>();
      if (newRule.type === "daily") {
        for (let d = 0; d < 7; d++) newWeekdays.add(d);
      } else if (newRule.type === "weekly") {
        newWeekdays.add(anchorWeekday);
      } else {
        for (const d of newRule.daysOfWeek ?? []) newWeekdays.add(d);
      }

      // Cancel future occurrences whose weekday is no longer in the rule.
      const keep: typeof sorted = [];
      for (const b of sorted) {
        if (newWeekdays.has(b.startAt.getDay())) {
          keep.push(b);
        } else {
          toCancelAll.push({ booking: b });
        }
      }

      // Reference cadence for added occurrences: prefer a kept occurrence
      // so the time-of-day matches surviving siblings exactly. Fall back to
      // the original anchor (e.g. when switching weekly→custom and dropping
      // the anchor day).
      const ref = keep[0] ?? sorted[0];
      const refPat = {
        hours: ref.startAt.getHours(),
        minutes: ref.startAt.getMinutes(),
        durationMs: ref.endAt.getTime() - ref.startAt.getTime(),
      };

      // Add new occurrences on newly-included weekdays within the boundary.
      if (cadenceEndBoundary) {
        const keepDateKeys = new Set(keep.map(b => dateKey(b.startAt)));
        // Walk from "today" (or the earliest future occurrence, whichever is
        // earlier) so newly-included weekdays that fall *before* the next
        // existing occurrence (e.g. weekly Fri → custom Mon/Wed/Fri on a
        // Monday) still get scheduled.
        const todayMidnight = new Date(now);
        todayMidnight.setHours(0, 0, 0, 0);
        const earliestFuture = new Date(sorted[0].startAt);
        earliestFuture.setHours(0, 0, 0, 0);
        const cursor =
          todayMidnight.getTime() < earliestFuture.getTime()
            ? todayMidnight
            : earliestFuture;

        const safetyCap = 104;
        let added = 0;
        while (cursor <= cadenceEndBoundary && (sorted.length + added) < safetyCap) {
          if (newWeekdays.has(cursor.getDay()) && !keepDateKeys.has(dateKey(cursor))) {
            const start = new Date(cursor);
            start.setHours(refPat.hours, refPat.minutes, 0, 0);
            if (start > now) {
              const end = new Date(start.getTime() + refPat.durationMs);
              if (!cadenceMaxBookingDate || start <= cadenceMaxBookingDate) {
                toAddAll.push({ roomId, start, end });
                added++;
              }
            }
          }
          cursor.setDate(cursor.getDate() + 1);
        }
      }
    }

    // Conflict check for newly-planned occurrences before mutating anything.
    if (toAddAll.length > 0) {
      const planRoomIds = [...new Set(toAddAll.map(a => a.roomId))];
      const existingForCheck = await db.select().from(bookingsTable).where(
        and(
          inArray(bookingsTable.roomId, planRoomIds),
          eq(bookingsTable.status, "confirmed"),
        ),
      );
      const cancelIds = new Set(toCancelAll.map(c => c.booking.id));
      for (const occ of toAddAll) {
        const room = cadenceRoomMap.get(occ.roomId);
        if (!room) continue;
        const effectiveBufferMinutes =
          room.bufferMinutes > 0 ? room.bufferMinutes : (cadenceSettings?.defaultBufferMinutes ?? 0);
        const bufferMs = effectiveBufferMinutes * 60 * 1000;
        for (const ex of existingForCheck) {
          if (ex.roomId !== occ.roomId) continue;
          if (cancelIds.has(ex.id)) continue;
          const exEnd = new Date(ex.endAt.getTime() + bufferMs);
          const newEndWithBuffer = new Date(occ.end.getTime() + bufferMs);
          if (occ.start < exEnd && newEndWithBuffer > ex.startAt) {
            res.status(409).json({
              error: `Cannot apply new recurrence: occurrence on ${occ.start.toISOString().slice(0, 10)} conflicts with an existing booking for "${room.displayName}".`,
            });
            return;
          }
        }
      }
    }

    // Cancel mismatched occurrences (DB + Microsoft 365)
    if (toCancelAll.length > 0) {
      const cancelIds = toCancelAll.map(c => c.booking.id);
      await db.delete(bookingsTable).where(inArray(bookingsTable.id, cancelIds));

      for (const c of toCancelAll) {
        cadenceRemovedOccurrences.push({
          id: c.booking.id,
          startAt: c.booking.startAt.toISOString(),
          endAt: c.booking.endAt.toISOString(),
          roomId: c.booking.roomId,
        });
        if (c.booking.m365EventId && isGraphConfigured()) {
          const r = cadenceRoomMap.get(c.booking.roomId);
          if (r) {
            try {
              await deleteRoomEvent(r.mailboxAddress, c.booking.m365EventId);
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              await logGraphFailureWithRetry(
                "delete",
                r.id,
                c.booking.id,
                `Failed to delete Microsoft 365 event while changing series cadence. Booking "${c.booking.title}" in "${r.displayName}" (event ${c.booking.m365EventId}). Error: ${errMsg}. Queued for automatic retry.`,
                { type: "delete", mailboxAddress: r.mailboxAddress, eventId: c.booking.m365EventId },
              );
            }
          }
        }
      }
    }

    // Insert newly-included occurrences (DB + Microsoft 365)
    if (toAddAll.length > 0) {
      const insertValues = toAddAll.map((occ) => ({
        bookedByName: booking.bookedByName,
        roomId: occ.roomId,
        bookedByEmail: booking.bookedByEmail,
        isTenantUser: booking.isTenantUser,
        userId: booking.userId,
        title: updates.title ?? booking.title,
        startAt: occ.start,
        endAt: occ.end,
        seatsNeeded: updates.seatsNeeded ?? booking.seatsNeeded,
        setupConfig: updates.setupConfig ?? booking.setupConfig,
        beverageFoodTables: updates.beverageFoodTables ?? booking.beverageFoodTables,
        equipment: updates.equipment ?? booking.equipment,
        refreshments: updates.refreshments ?? booking.refreshments,
        notes: "notes" in updates ? (updates.notes ?? null) : booking.notes,
        status: "confirmed" as const,
        m365EventId: null as string | null,
        recurringGroupId: booking.recurringGroupId,
        recurrenceRule: booking.recurrenceRule,
      }));
      const inserted = await db.insert(bookingsTable).values(insertValues).returning();

      // Persist attendees on the newly added cadence-change occurrences too.
      if (seriesEffectiveAttendees.length > 0) {
        const attendeeRows = inserted.flatMap((nb) =>
          seriesEffectiveAttendees.map((a) => ({
            bookingId: nb.id,
            email: a.email,
            displayName: a.displayName,
            type: a.type,
          })),
        );
        if (attendeeRows.length > 0) {
          await db.insert(bookingAttendeesTable).values(attendeeRows);
        }
      }

      const graphEnabled = isGraphConfigured();
      for (let i = 0; i < toAddAll.length; i++) {
        const occ = toAddAll[i];
        const newBooking = inserted[i];
        const room = cadenceRoomMap.get(occ.roomId);
        if (!newBooking) continue;
        cadenceAddedOccurrences.push({
          id: newBooking.id,
          startAt: newBooking.startAt.toISOString(),
          endAt: newBooking.endAt.toISOString(),
          roomId: newBooking.roomId,
        });
        if (!graphEnabled || !room) continue;
        const eventBody =
          `Booked via Room Booking system.\nSetup: ${newBooking.setupConfig}\nSeats needed: ${newBooking.seatsNeeded}` +
          `${newBooking.notes ? `\nNotes: ${newBooking.notes}` : ""}` +
          `\n\nBooker: ${newBooking.bookedByName} <${newBooking.bookedByEmail}>`;
        let eventId: string | null = null;
        let createErrorDetail = "";
        try {
          eventId = await createRoomEvent(
            room.mailboxAddress,
            newBooking.title,
            occ.start.toISOString(),
            occ.end.toISOString(),
            newBooking.bookedByName,
            newBooking.bookedByEmail,
            eventBody,
            seriesEffectiveAttendees,
          );
        } catch (err) {
          eventId = null;
          createErrorDetail = err instanceof Error ? err.message : String(err);
        }
        if (eventId) {
          await db
            .update(bookingsTable)
            .set({ m365EventId: eventId })
            .where(eq(bookingsTable.id, newBooking.id));
        } else {
          const suffix = createErrorDetail ? ` Error: ${createErrorDetail}.` : "";
          await logGraphFailureWithRetry(
            "create",
            room.id,
            newBooking.id,
            `Failed to create Microsoft 365 event while changing series cadence "${newBooking.title}" in "${room.displayName}" on ${occ.start.toISOString()}.${suffix} Queued for automatic retry.`,
            {
              type: "create",
              mailboxAddress: room.mailboxAddress,
              subject: newBooking.title,
              startDateTime: occ.start.toISOString(),
              endDateTime: occ.end.toISOString(),
              organizerName: newBooking.bookedByName,
              organizerEmail: newBooking.bookedByEmail,
              body: eventBody,
              extraAttendees: seriesEffectiveAttendees,
            },
          );
        }
      }
    }

    // Persist the new stored recurrence rule on every row of the series so
    // future series edits use the updated cadence.
    const updatedStoredRule: StoredRecurrenceRule = {
      type: newRule.type,
      ...(newRule.type === "custom" && newRule.daysOfWeek
        ? { daysOfWeek: [...newRule.daysOfWeek].sort((a, b) => a - b) }
        : {}),
      ...(storedRuleBeforeRecurrenceChange?.endDate || newEndDate
        ? {
            endDate: newEndDate
              ? new Date(newEndDate).toISOString()
              : storedRuleBeforeRecurrenceChange!.endDate!,
          }
        : {}),
      ...(storedRuleBeforeRecurrenceChange?.occurrenceCount
        ? { occurrenceCount: storedRuleBeforeRecurrenceChange.occurrenceCount }
        : {}),
    };
    await db
      .update(bookingsTable)
      .set({ recurrenceRule: updatedStoredRule })
      .where(eq(bookingsTable.recurringGroupId, booking.recurringGroupId));
  }

  // Audit trail: record series-length changes (shorten/extend) made by an admin against a series they don't own.
  if (
    adminEditingOthers &&
    (shortenedOccurrences.length > 0 ||
      addedOccurrences.length > 0 ||
      cadenceRemovedOccurrences.length > 0 ||
      cadenceAddedOccurrences.length > 0 ||
      newRule !== undefined)
  ) {
    const lengthChanges: BookingAuditChange[] = [];
    if (shortenedOccurrences.length > 0) {
      lengthChanges.push({
        field: "occurrencesRemoved",
        before: { count: shortenedOccurrences.length, occurrences: shortenedOccurrences },
        after: null,
      });
    }
    if (addedOccurrences.length > 0) {
      lengthChanges.push({
        field: "occurrencesAdded",
        before: null,
        after: { count: addedOccurrences.length, occurrences: addedOccurrences },
      });
    }
    if (newEndDate !== undefined) {
      lengthChanges.push({
        field: "seriesEndDate",
        before: null,
        after: newEndDate,
      });
    }
    if (extendOccurrences !== undefined) {
      lengthChanges.push({
        field: "extendOccurrencesRequested",
        before: null,
        after: extendOccurrences,
      });
    }
    if (newRule !== undefined) {
      lengthChanges.push({
        field: "recurrenceRule",
        before: storedRuleBeforeRecurrenceChange as unknown as BookingAuditChange["before"],
        after: {
          type: newRule.type,
          ...(newRule.daysOfWeek ? { daysOfWeek: newRule.daysOfWeek } : {}),
        },
      });
    }
    if (cadenceRemovedOccurrences.length > 0) {
      lengthChanges.push({
        field: "cadenceOccurrencesRemoved",
        before: { count: cadenceRemovedOccurrences.length, occurrences: cadenceRemovedOccurrences },
        after: null,
      });
    }
    if (cadenceAddedOccurrences.length > 0) {
      lengthChanges.push({
        field: "cadenceOccurrencesAdded",
        before: null,
        after: { count: cadenceAddedOccurrences.length, occurrences: cadenceAddedOccurrences },
      });
    }
    await recordBookingAudit(
      "series",
      [booking.id],
      booking.recurringGroupId,
      booking.bookedByEmail,
      { id: user.id, name: user.name, email: user.email },
      lengthChanges,
    );
  }

  // Refresh series rooms (set may have changed after extension/shortening).
  // Scope to future + confirmed only so Graph sync below never touches past
  // events — past attendee/title state must remain immutable.
  const updatedSeries = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
      eq(bookingsTable.status, "confirmed"),
      gte(bookingsTable.startAt, now),
    ),
  );
  const seriesRoomIds = [...new Set(updatedSeries.map(b => b.roomId))];
  const seriesRooms = seriesRoomIds.length > 0
    ? await db.select().from(roomsTable).where(inArray(roomsTable.id, seriesRoomIds))
    : [];
  const seriesRoomMap = new Map(seriesRooms.map(r => [r.id, r]));
  void extensionWarning;

  // Sync Microsoft 365 calendar events for each future occurrence when title, notes, or attendees changed
  const titleOrNotesChanged = body.data.title !== undefined || "notes" in body.data;
  if ((titleOrNotesChanged || seriesAttendeesChanged) && isGraphConfigured()) {
    const changedFields: string[] = [];
    if (body.data.title !== undefined) changedFields.push("title");
    if ("notes" in body.data) changedFields.push("notes");
    if (seriesAttendeesChanged) changedFields.push("attendees");
    let graphFailureCount = 0;
    for (const b of updatedSeries) {
      if (!b.m365EventId) continue;
      const r = seriesRoomMap.get(b.roomId);
      if (!r) continue;

      const eventBody =
        `Booked via Room Booking system.\nSetup: ${b.setupConfig}\nSeats needed: ${b.seatsNeeded}` +
        `${b.notes ? `\nNotes: ${b.notes}` : ""}` +
        `\n\nBooker: ${b.bookedByName} <${b.bookedByEmail}>`;

      const graphUpdates: {
        subject?: string;
        body?: string;
        attendees?: Array<{ organizerName: string; organizerEmail: string; extras: ExtraAttendee[] }>;
      } = {};
      if (titleOrNotesChanged) {
        graphUpdates.subject = b.title;
        graphUpdates.body = eventBody;
      }
      if (seriesAttendeesChanged) {
        graphUpdates.attendees = [{
          organizerName: b.bookedByName,
          organizerEmail: b.bookedByEmail,
          extras: seriesEffectiveAttendees,
        }];
      }
      const ok = await updateRoomEvent(r.mailboxAddress, b.m365EventId, graphUpdates);
      if (!ok) {
        graphFailureCount++;
        // Queue for background retry; admins are emailed only if retries exhaust.
        await logGraphFailureWithRetry(
          "update",
          r.id,
          b.id,
          `Failed to sync Microsoft 365 event during series edit. Booking "${b.title}" in "${r.displayName}" (event ${b.m365EventId}). Queued for automatic retry.`,
          {
            type: "update",
            mailboxAddress: r.mailboxAddress,
            eventId: b.m365EventId,
            updates: graphUpdates,
          },
        );
      }
    }
    if (graphFailureCount > 0) {
      req.log.warn(
        { recurringGroupId: booking.recurringGroupId, graphFailureCount },
        "Some Microsoft 365 event updates failed during series edit",
      );
    }
  }

  // The original anchor booking may have been deleted by a "shorten" or
  // cadence change above. Re-fetch it; if it's gone, fall back to the
  // earliest remaining occurrence in the series so the client still gets a
  // representative booking back. If the entire series is now empty, return
  // the in-memory pre-mutation row marked as cancelled.
  let [updatedBooking] = await db
    .select()
    .from(bookingsTable)
    .where(eq(bookingsTable.id, booking.id))
    .limit(1);
  if (!updatedBooking) {
    const [fallback] = await db
      .select()
      .from(bookingsTable)
      .where(
        and(
          eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
          eq(bookingsTable.status, "confirmed"),
        ),
      )
      .orderBy(bookingsTable.startAt)
      .limit(1);
    updatedBooking = fallback ?? { ...booking, status: "cancelled" };
  }
  const responseRoom = seriesRoomMap.get(updatedBooking.roomId);
  const roomName = responseRoom?.displayName ?? "Unknown Room";
  const seriesAttendees =
    (await loadAttendeesMap([updatedBooking.id])).get(updatedBooking.id) ?? [];

  req.log.info(
    { recurringGroupId: booking.recurringGroupId, updatedCount: seriesIds.length, userId: user.id },
    "Recurring series updated",
  );
  res.json(GetBookingResponse.parse(formatBooking(updatedBooking, roomName, seriesAttendees)));
});

// GET /bookings/:id — Get a specific booking
router.get("/bookings/:id", requireAuth, async (req, res): Promise<void> => {
  const params = GetBookingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const user = (req as AuthRequest).user!;
  const [booking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, params.data.id)).limit(1);

  if (!booking) {
    res.status(404).json({ error: "Booking not found" });
    return;
  }

  if (booking.bookedByEmail !== user.email && !user.isAdmin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);
  const roomName = room?.displayName ?? "Unknown Room";
  const attendeesMap = await loadAttendeesMap([booking.id]);

  res.json(GetBookingResponse.parse(formatBooking(booking, roomName, attendeesMap.get(booking.id) ?? [])));
});

// GET /bookings/:id/audit-logs — Admin-only audit history for a booking
router.get("/bookings/:id/audit-logs", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = ListBookingAuditLogsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [booking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, params.data.id)).limit(1);
  if (!booking) {
    res.status(404).json({ error: "Booking not found" });
    return;
  }

  // Return audit entries for this booking plus any others in the same recurring series
  const whereExpr = booking.recurringGroupId
    ? eq(bookingAuditLogsTable.recurringGroupId, booking.recurringGroupId)
    : eq(bookingAuditLogsTable.bookingId, booking.id);

  const logs = await db.select().from(bookingAuditLogsTable).where(whereExpr).orderBy(
    desc(bookingAuditLogsTable.createdAt),
  );

  const result = logs.map((l) => ({
    id: l.id,
    bookingId: l.bookingId,
    recurringGroupId: l.recurringGroupId ?? null,
    scope: l.scope,
    adminName: l.adminName,
    adminEmail: l.adminEmail,
    ownerEmail: l.ownerEmail,
    changes: l.changes,
    createdAt: l.createdAt.toISOString(),
  }));

  res.json(ListBookingAuditLogsResponse.parse(result));
});

// DELETE /bookings/:id — Cancel a single booking
router.delete("/bookings/:id", requireAuth, async (req, res): Promise<void> => {
  const params = CancelBookingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const user = (req as AuthRequest).user!;
  const [booking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, params.data.id)).limit(1);

  if (!booking) {
    res.status(404).json({ error: "Booking not found" });
    return;
  }

  if (booking.bookedByEmail !== user.email && !user.isAdmin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);

  // Cancel optimistically: remove the booking from our database first, then
  // attempt to delete the Microsoft 365 event. If the Graph delete fails
  // transiently, queue a retry — the worker will heal it in the background
  // and only escalate to admins if all retries are exhausted.
  await db.delete(bookingsTable).where(eq(bookingsTable.id, booking.id));

  if (booking.m365EventId && room) {
    try {
      await deleteRoomEvent(room.mailboxAddress, booking.m365EventId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await logGraphFailureWithRetry(
        "delete",
        room.id,
        booking.id,
        `Failed to delete Microsoft 365 event for booking "${booking.title}" in "${room.displayName}" (event ${booking.m365EventId}). Error: ${errMsg}. Queued for automatic retry.`,
        { type: "delete", mailboxAddress: room.mailboxAddress, eventId: booking.m365EventId },
      );
    }
  }

  if (room) {
    sendBookingNotifications(booking, room.displayName, "cancelled").catch(() => {});
    if (booking.bookedByEmail !== user.email) {
      sendBookingCancelledByAdminNotification(booking, room.displayName, {
        name: user.name,
        email: user.email,
      }).catch(() => {});
    }
  }

  req.log.info({ bookingId: booking.id, userId: user.id }, "Booking deleted");
  res.sendStatus(204);
});

// DELETE /bookings/:id/series — Cancel all future bookings in the same recurring series
router.delete("/bookings/:id/series", requireAuth, async (req, res): Promise<void> => {
  const params = CancelBookingParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const user = (req as AuthRequest).user!;
  const [booking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, params.data.id)).limit(1);

  if (!booking) {
    res.status(404).json({ error: "Booking not found" });
    return;
  }

  if (booking.bookedByEmail !== user.email && !user.isAdmin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  if (!booking.recurringGroupId) {
    res.status(404).json({ error: "This booking is not part of a recurring series." });
    return;
  }

  const now = new Date();

  // Find all future confirmed bookings in the same series (including this one if in future)
  const seriesBookings = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
      eq(bookingsTable.status, "confirmed"),
      gte(bookingsTable.startAt, now),
    ),
  );

  if (seriesBookings.length === 0) {
    res.status(404).json({ error: "No future bookings found in this series." });
    return;
  }

  // Load rooms needed for Graph cleanup
  const seriesRoomIds = [...new Set(seriesBookings.map(b => b.roomId))];
  const seriesRooms = await db.select().from(roomsTable).where(inArray(roomsTable.id, seriesRoomIds));
  const seriesRoomMap = new Map(seriesRooms.map(r => [r.id, r]));

  // Cancel optimistically: remove the series from our database first, then
  // attempt the Microsoft 365 deletes. Any transient Graph failures are
  // queued for retry; admins are only notified after retries are exhausted.
  const seriesIds = seriesBookings.map(b => b.id);
  await db.delete(bookingsTable).where(inArray(bookingsTable.id, seriesIds));

  for (const b of seriesBookings) {
    if (b.m365EventId) {
      const room = seriesRoomMap.get(b.roomId);
      if (room) {
        try {
          await deleteRoomEvent(room.mailboxAddress, b.m365EventId);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          await logGraphFailureWithRetry(
            "delete",
            room.id,
            b.id,
            `Recurring series cancellation: failed to delete Microsoft 365 event for "${b.title}" in "${room.displayName}" (event ${b.m365EventId}). Error: ${errMsg}. Queued for automatic retry.`,
            { type: "delete", mailboxAddress: room.mailboxAddress, eventId: b.m365EventId },
          );
        }
      }
    }
  }

  if (booking.bookedByEmail !== user.email) {
    sendBookingSeriesCancelledByAdminNotification(seriesBookings, seriesRoomMap, {
      name: user.name,
      email: user.email,
    }).catch(() => {});
  }

  req.log.info(
    { recurringGroupId: booking.recurringGroupId, cancelledCount: seriesIds.length, userId: user.id },
    "Recurring series cancelled",
  );
  res.sendStatus(204);
});

export default router;
