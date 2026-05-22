import { Router } from "express";
import { eq, and, gte, lte, desc, inArray, isNull } from "drizzle-orm";
import { randomUUID } from "crypto";
import { db, bookingsTable, roomsTable, adminContactsTable, settingsTable, graphFailureLogsTable, bookingAuditLogsTable, type BookingAuditChange, type StoredRecurrenceRule } from "@workspace/db";
import {
  CreateBookingBody,
  GetBookingParams,
  CancelBookingParams,
  UpdateBookingBody,
  ListBookingsResponse,
  ListUpcomingBookingsResponse,
  GetBookingResponse,
  ListBookingAuditLogsParams,
  ListBookingAuditLogsResponse,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { createRoomEvent, deleteRoomEvent, updateRoomEvent, sendNotificationEmail, isGraphConfigured, getRoomCalendarEvents } from "../lib/graph";

const router = Router();

function formatBooking(
  b: typeof bookingsTable.$inferSelect,
  roomName: string,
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
    notes: b.notes ?? null,
    status: b.status,
    bookedByName: b.bookedByName,
    bookedByEmail: b.bookedByEmail,
    m365EventId: b.m365EventId ?? null,
    recurringGroupId: b.recurringGroupId ?? null,
    createdAt: b.createdAt.toISOString(),
  };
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

  const result = userBookings.map(b => formatBooking(b, roomMap.get(b.roomId) ?? "Unknown Room"));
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
  const result = upcoming.map(b => formatBooking(b, roomMap.get(b.roomId) ?? "Unknown Room"));
  res.json(ListUpcomingBookingsResponse.parse(result));
});

// POST /bookings — Create a booking (supports recurrence and multi-room)
router.post("/bookings", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user!;
  const parsed = CreateBookingBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { roomId, startAt, endAt, title, seatsNeeded, setupConfig, notes, recurrence, additionalRoomIds } = parsed.data;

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

  for (const room of rooms) {
    if (seatsNeeded > room.capacity) {
      res.status(400).json({ error: `Room "${room.displayName}" capacity is ${room.capacity} seats` });
      return;
    }
  }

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

  // Graph integration: create calendar events for each occurrence × room
  // We collect eventIds keyed by [roomIndex][occurrenceIndex] to persist later.
  // On any failure we clean up already-created events and abort.
  const createdEventIds: Array<Array<string | null>> = rooms.map(() =>
    occurrences.map(() => null),
  );

  if (graphEnabled) {
    const eventBody = `Booked via Room Booking system.\nSetup: ${setupConfig}\nSeats needed: ${seatsNeeded}${notes ? `\nNotes: ${notes}` : ""}`;

    for (let ri = 0; ri < rooms.length; ri++) {
      const room = rooms[ri];
      const effectiveBufferMinutes =
        room.bufferMinutes > 0 ? room.bufferMinutes : (settings?.defaultBufferMinutes ?? 0);
      const bufferMs = effectiveBufferMinutes * 60 * 1000;

      for (let oi = 0; oi < occurrences.length; oi++) {
        const occ = occurrences[oi];

        // Check Graph calendar for conflicts on this room × occurrence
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
          // Clean up any events already created
          await cleanupGraphEvents(rooms, createdEventIds);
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
          await cleanupGraphEvents(rooms, createdEventIds);
          res.status(409).json({
            error: `Time slot on ${occ.start.toISOString().slice(0, 10)} conflicts with an existing event in "${room.displayName}"'s Microsoft 365 calendar.`,
          });
          return;
        }

        const eventId = await createRoomEvent(
          room.mailboxAddress,
          title,
          occ.start.toISOString(),
          occ.end.toISOString(),
          user.name,
          user.email,
          eventBody,
        );

        if (!eventId) {
          await logGraphFailure(
            "create",
            room.id,
            null,
            `Failed to create Microsoft 365 calendar event for room "${room.displayName}" (${room.mailboxAddress}). Booking "${title}" by ${user.email} on ${occ.start.toISOString()}.`,
          );
          sendGraphFailureNotification(
            "create",
            room.id,
            room.displayName,
            room.mailboxAddress,
            `Booking title: "${title}"\nBooked by: ${user.name} (${user.email})\nStart: ${occ.start.toISOString()}\nEnd: ${occ.end.toISOString()}`,
          ).catch(() => {});
          await cleanupGraphEvents(rooms, createdEventIds);
          res.status(502).json({
            error: "Failed to create a calendar event on a room's Microsoft 365 mailbox. Please try again or contact support.",
          });
          return;
        }

        createdEventIds[ri][oi] = eventId;
      }
    }
  }

  // Build and insert all booking rows
  type BookingInsertValue = Parameters<typeof db.insert>[0] extends infer T
    ? T extends { values: (v: infer V) => unknown } ? V : never
    : never;

  const insertValues = rooms.flatMap((room, ri) =>
    occurrences.map((occ, oi) => ({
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
      notes: notes ?? null,
      status: "confirmed" as const,
      m365EventId: createdEventIds[ri][oi],
      recurringGroupId,
      recurrenceRule: storedRecurrenceRule,
    })),
  );

  const createdBookings = await db.insert(bookingsTable).values(insertValues).returning();

  // Send admin notifications for the first booking (fire-and-forget)
  if (createdBookings[0]) {
    const primaryRoom = roomMap.get(createdBookings[0].roomId);
    if (primaryRoom) {
      sendBookingNotifications(createdBookings[0], primaryRoom.displayName, "created").catch(() => {});
    }
  }

  const firstBooking = createdBookings[0];
  const firstRoom = roomMap.get(firstBooking.roomId);
  const result = formatBooking(firstBooking, firstRoom?.displayName ?? "Unknown Room");

  req.log.info(
    { bookingId: firstBooking.id, roomIds: uniqueRoomIds, occurrences: occurrences.length, recurringGroupId },
    "Booking(s) created",
  );
  res.status(201).json(GetBookingResponse.parse(result));
});

// Helper: clean up Graph calendar events that were pre-created before a failure
async function cleanupGraphEvents(
  rooms: Array<typeof roomsTable.$inferSelect>,
  createdEventIds: Array<Array<string | null>>,
): Promise<void> {
  for (let ri = 0; ri < rooms.length; ri++) {
    for (let oi = 0; oi < createdEventIds[ri].length; oi++) {
      const eventId = createdEventIds[ri][oi];
      if (eventId) {
        try {
          await deleteRoomEvent(rooms[ri].mailboxAddress, eventId);
        } catch (err) {
          // Best-effort cleanup; notify admins of orphaned event
          const room = rooms[ri];
          const errMsg = err instanceof Error ? err.message : String(err);
          await logGraphFailure(
            "delete",
            room.id,
            null,
            `Orphaned Microsoft 365 calendar event after rollback cleanup failed. Event ID ${eventId} in "${room.displayName}". Error: ${errMsg}`,
          );
          const details =
            `An orphaned Microsoft 365 calendar event remains in the room's mailbox after booking rollback cleanup failed.\n` +
            `Orphaned event ID: ${eventId}\n` +
            `Error: ${errMsg}`;
          sendGraphFailureNotification("delete", room.id, room.displayName, room.mailboxAddress, details).catch(
            () => {},
          );
        }
      }
    }
  }
}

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

  if (body.data.extendOccurrences !== undefined || body.data.newEndDate !== undefined) {
    res.status(400).json({
      error: "extendOccurrences and newEndDate are only valid on PATCH /bookings/:id/series.",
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

  if (targetRoom && effectiveSeats > targetRoom.capacity) {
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
  if ("notes" in body.data) updates.notes = body.data.notes ?? null;
  if (newStartAt) updates.startAt = newStartAt;
  if (newEndAt) updates.endAt = newEndAt;
  if (roomChanged) updates.roomId = effectiveRoomId;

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

    const newEventId = await createRoomEvent(
      targetRoom.mailboxAddress,
      effectiveTitle,
      effectiveStart.toISOString(),
      effectiveEnd.toISOString(),
      booking.bookedByName,
      booking.bookedByEmail,
      eventBody,
    );

    if (!newEventId) {
      await logGraphFailure(
        "create",
        targetRoom.id,
        booking.id,
        `Failed to create Microsoft 365 event on new room "${targetRoom.displayName}" (${targetRoom.mailboxAddress}) during room change for booking "${booking.title}".`,
      );
      sendGraphFailureNotification(
        "create",
        targetRoom.id,
        targetRoom.displayName,
        targetRoom.mailboxAddress,
        `Room change failed.\nBooking ID: ${booking.id}\nBooking title: "${effectiveTitle}"\nBooked by: ${booking.bookedByName} (${booking.bookedByEmail})\nNew start: ${effectiveStart.toISOString()}\nNew end: ${effectiveEnd.toISOString()}\nNo changes were saved.`,
      ).catch(() => {});
      res.status(502).json({
        error: "Failed to create a calendar event on the new room's Microsoft 365 mailbox. The booking was not changed.",
      });
      return;
    }

    if (booking.m365EventId && oldRoomForMove) {
      try {
        await deleteRoomEvent(oldRoomForMove.mailboxAddress, booking.m365EventId);
      } catch (err) {
        // Roll back: remove the event we just created on the new room so we
        // don't leave duplicates on both calendars and don't drift the DB.
        const errMsg = err instanceof Error ? err.message : String(err);
        try {
          await deleteRoomEvent(targetRoom.mailboxAddress, newEventId);
        } catch (cleanupErr) {
          const cleanupMsg = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
          await logGraphFailure(
            "delete",
            targetRoom.id,
            booking.id,
            `Orphaned Microsoft 365 event after room-change rollback. Event ${newEventId} on "${targetRoom.displayName}" could not be removed: ${cleanupMsg}`,
          );
          sendGraphFailureNotification(
            "delete",
            targetRoom.id,
            targetRoom.displayName,
            targetRoom.mailboxAddress,
            `Room-change rollback could not delete the newly created event.\nOrphaned event ID: ${newEventId}\nBooking ID: ${booking.id}\nError: ${cleanupMsg}`,
          ).catch(() => {});
        }
        await logGraphFailure(
          "delete",
          oldRoomForMove.id,
          booking.id,
          `Failed to delete old Microsoft 365 event ${booking.m365EventId} from "${oldRoomForMove.displayName}" during room change. Error: ${errMsg}`,
        );
        sendGraphFailureNotification(
          "delete",
          oldRoomForMove.id,
          oldRoomForMove.displayName,
          oldRoomForMove.mailboxAddress,
          `Room change failed while removing the old event.\nBooking ID: ${booking.id}\nBooking title: "${booking.title}"\nOld event ID: ${booking.m365EventId}\nError: ${errMsg}\nNo changes were saved.`,
        ).catch(() => {});
        res.status(502).json({
          error: "Failed to remove the existing calendar event from the previous room's Microsoft 365 mailbox. The booking was not changed.",
        });
        return;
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

  // Sync Microsoft 365 calendar event when title, notes, or time changed.
  // Note: when the room changes, the existing event remains on the old room's calendar,
  // so we skip the time/title sync in that case to avoid PATCHing the wrong mailbox.
  const titleOrNotesChanged = body.data.title !== undefined || "notes" in body.data;
  const shouldSyncGraph = (titleOrNotesChanged || timeChanged) && !roomChanged;
  if (shouldSyncGraph && updated.m365EventId && room && isGraphConfigured()) {
    const eventBody =
      `Booked via Room Booking system.\nSetup: ${updated.setupConfig}\nSeats needed: ${updated.seatsNeeded}` +
      `${updated.notes ? `\nNotes: ${updated.notes}` : ""}` +
      `\n\nBooker: ${updated.bookedByName} <${updated.bookedByEmail}>`;

    const graphUpdates: { subject?: string; body?: string; startDateTime?: string; endDateTime?: string } = {};
    if (titleOrNotesChanged) {
      graphUpdates.subject = updated.title;
      graphUpdates.body = eventBody;
    }
    if (timeChanged) {
      graphUpdates.startDateTime = updated.startAt.toISOString();
      graphUpdates.endDateTime = updated.endAt.toISOString();
    }

    const ok = await updateRoomEvent(room.mailboxAddress, updated.m365EventId, graphUpdates);
    if (!ok) {
      req.log.warn(
        { bookingId: updated.id, eventId: updated.m365EventId },
        "Booking updated in DB but Microsoft 365 event sync failed",
      );
      await logGraphFailure(
        "update",
        room.id,
        updated.id,
        `Failed to sync Microsoft 365 event after booking edit. Booking "${updated.title}" in "${room.displayName}" (event ${updated.m365EventId}).`,
      );
      const changedFields: string[] = [];
      if (body.data.title !== undefined) changedFields.push("title");
      if ("notes" in body.data) changedFields.push("notes");
      if (timeChanged) {
        if (newStartAt) changedFields.push("startAt");
        if (newEndAt) changedFields.push("endAt");
      }
      sendGraphFailureNotification(
        "update",
        room.id,
        room.displayName,
        room.mailboxAddress,
        `Booking edit failed to sync to Microsoft 365.\n` +
          `Booking ID: ${updated.id}\n` +
          `Booking title: "${updated.title}"\n` +
          `Room: ${room.displayName}\n` +
          `Booked by: ${updated.bookedByName} (${updated.bookedByEmail})\n` +
          `Changed field(s): ${changedFields.join(", ") || "(none)"}\n` +
          `Start: ${updated.startAt.toISOString()}\n` +
          `End: ${updated.endAt.toISOString()}\n` +
          `M365 Event ID: ${updated.m365EventId}`,
      ).catch(() => {});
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
  res.json(GetBookingResponse.parse(formatBooking(updated, roomName)));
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
  if ("notes" in body.data) updates.notes = body.data.notes ?? null;

  const seriesIds = seriesBookings.map(b => b.id);
  const adminEditingOthers = user.isAdmin && booking.bookedByEmail !== user.email;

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
          if (b.m365EventId && isGraphConfigured()) {
            const r = cancelRoomMap.get(b.roomId);
            if (r) {
              try {
                await deleteRoomEvent(r.mailboxAddress, b.m365EventId);
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                await logGraphFailure(
                  "delete",
                  r.id,
                  b.id,
                  `Failed to delete Microsoft 365 event while shortening series. Booking "${b.title}" in "${r.displayName}" (event ${b.m365EventId}). Error: ${errMsg}`,
                );
                sendGraphFailureNotification(
                  "delete",
                  r.id,
                  r.displayName,
                  r.mailboxAddress,
                  `Series shortening failed.\nBooking title: "${b.title}"\nBooked by: ${b.bookedByName} (${b.bookedByEmail})\nStart: ${b.startAt.toISOString()}\nEnd: ${b.endAt.toISOString()}\nM365 Event ID: ${b.m365EventId}`,
                ).catch(() => {});
                res.status(502).json({
                  error: "Could not remove one or more Microsoft 365 calendar events while shortening the series. No occurrences were cancelled. Please try again or contact an administrator.",
                });
                return;
              }
            }
          }
        }

        for (const b of toCancel) {
          shortenedOccurrences.push({
            id: b.id,
            startAt: b.startAt.toISOString(),
            endAt: b.endAt.toISOString(),
            roomId: b.roomId,
          });
        }
        await db.delete(bookingsTable).where(inArray(bookingsTable.id, toCancel.map(b => b.id)));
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

      // Graph: create events and capture IDs; rollback on any failure
      const roomList = [...plannedPerRoom.keys()].map(id => extensionRoomMap.get(id)!).filter(Boolean);
      const plannedFlat: NewOcc[] = [...plannedPerRoom.entries()].flatMap(([, occs]) => occs);
      const createdEventIds: Array<string | null> = plannedFlat.map(() => null);

      const graphEnabled = isGraphConfigured();
      if (graphEnabled) {
        for (let i = 0; i < plannedFlat.length; i++) {
          const occ = plannedFlat[i];
          const room = extensionRoomMap.get(occ.roomId);
          if (!room) continue;
          const eventBody =
            `Booked via Room Booking system.\nSetup: ${booking.setupConfig}\nSeats needed: ${booking.seatsNeeded}` +
            `${booking.notes ? `\nNotes: ${booking.notes}` : ""}` +
            `\n\nBooker: ${booking.bookedByName} <${booking.bookedByEmail}>`;

          const eventId = await createRoomEvent(
            room.mailboxAddress,
            updates.title ?? booking.title,
            occ.start.toISOString(),
            occ.end.toISOString(),
            booking.bookedByName,
            booking.bookedByEmail,
            eventBody,
          );

          if (!eventId) {
            // Rollback any already-created events
            for (let j = 0; j < i; j++) {
              const prior = plannedFlat[j];
              const priorEv = createdEventIds[j];
              const priorRoom = extensionRoomMap.get(prior.roomId);
              if (priorEv && priorRoom) {
                try { await deleteRoomEvent(priorRoom.mailboxAddress, priorEv); } catch { /* best effort */ }
              }
            }
            await logGraphFailure(
              "create",
              room.id,
              null,
              `Failed to create Microsoft 365 event while extending series "${booking.title}" in "${room.displayName}" on ${occ.start.toISOString()}.`,
            );
            res.status(502).json({
              error: "Failed to create a Microsoft 365 calendar event for the new occurrence. No new occurrences were added. Please try again.",
            });
            return;
          }
          createdEventIds[i] = eventId;
        }
      }
      void roomList;

      // Insert all new bookings
      const insertValues = plannedFlat.map((occ, i) => ({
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
        notes: "notes" in updates ? (updates.notes ?? null) : booking.notes,
        status: "confirmed" as const,
        m365EventId: createdEventIds[i],
        recurringGroupId: booking.recurringGroupId,
        recurrenceRule: booking.recurrenceRule,
      }));
      if (insertValues.length > 0) {
        const inserted = await db.insert(bookingsTable).values(insertValues).returning();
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

  // Audit trail: record series-length changes (shorten/extend) made by an admin against a series they don't own.
  if (adminEditingOthers && (shortenedOccurrences.length > 0 || addedOccurrences.length > 0)) {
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
    await recordBookingAudit(
      "series",
      [booking.id],
      booking.recurringGroupId,
      booking.bookedByEmail,
      { id: user.id, name: user.name, email: user.email },
      lengthChanges,
    );
  }

  // Refresh series rooms (set may have changed after extension/shortening)
  const updatedSeries = await db.select().from(bookingsTable).where(
    eq(bookingsTable.recurringGroupId, booking.recurringGroupId),
  );
  const seriesRoomIds = [...new Set(updatedSeries.map(b => b.roomId))];
  const seriesRooms = seriesRoomIds.length > 0
    ? await db.select().from(roomsTable).where(inArray(roomsTable.id, seriesRoomIds))
    : [];
  const seriesRoomMap = new Map(seriesRooms.map(r => [r.id, r]));
  void extensionWarning;

  // Sync Microsoft 365 calendar events for each future occurrence when title or notes changed
  const titleOrNotesChanged = body.data.title !== undefined || "notes" in body.data;
  if (titleOrNotesChanged && isGraphConfigured()) {
    const changedFields: string[] = [];
    if (body.data.title !== undefined) changedFields.push("title");
    if ("notes" in body.data) changedFields.push("notes");
    let graphFailureCount = 0;
    for (const b of updatedSeries) {
      if (!b.m365EventId) continue;
      const r = seriesRoomMap.get(b.roomId);
      if (!r) continue;

      const eventBody =
        `Booked via Room Booking system.\nSetup: ${b.setupConfig}\nSeats needed: ${b.seatsNeeded}` +
        `${b.notes ? `\nNotes: ${b.notes}` : ""}` +
        `\n\nBooker: ${b.bookedByName} <${b.bookedByEmail}>`;

      const ok = await updateRoomEvent(r.mailboxAddress, b.m365EventId, {
        subject: b.title,
        body: eventBody,
      });
      if (!ok) {
        graphFailureCount++;
        await logGraphFailure(
          "update",
          r.id,
          b.id,
          `Failed to sync Microsoft 365 event during series edit. Booking "${b.title}" in "${r.displayName}" (event ${b.m365EventId}).`,
        );
        sendGraphFailureNotification(
          "update",
          r.id,
          r.displayName,
          r.mailboxAddress,
          `Series edit failed to sync to Microsoft 365.\n` +
            `Booking ID: ${b.id}\n` +
            `Recurring series ID: ${booking.recurringGroupId}\n` +
            `Booking title: "${b.title}"\n` +
            `Room: ${r.displayName}\n` +
            `Booked by: ${b.bookedByName} (${b.bookedByEmail})\n` +
            `Changed field(s): ${changedFields.join(", ") || "(none)"}\n` +
            `Start: ${b.startAt.toISOString()}\n` +
            `End: ${b.endAt.toISOString()}\n` +
            `M365 Event ID: ${b.m365EventId}`,
        ).catch(() => {});
      }
    }
    if (graphFailureCount > 0) {
      req.log.warn(
        { recurringGroupId: booking.recurringGroupId, graphFailureCount },
        "Some Microsoft 365 event updates failed during series edit",
      );
    }
  }

  const [updatedBooking] = await db.select().from(bookingsTable).where(eq(bookingsTable.id, booking.id)).limit(1);
  const room = seriesRoomMap.get(booking.roomId);
  const roomName = room?.displayName ?? "Unknown Room";

  req.log.info(
    { recurringGroupId: booking.recurringGroupId, updatedCount: seriesIds.length, userId: user.id },
    "Recurring series updated",
  );
  res.json(GetBookingResponse.parse(formatBooking(updatedBooking, roomName)));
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

  res.json(GetBookingResponse.parse(formatBooking(booking, roomName)));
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

  if (booking.m365EventId && room) {
    try {
      await deleteRoomEvent(room.mailboxAddress, booking.m365EventId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await logGraphFailure(
        "delete",
        room.id,
        booking.id,
        `Failed to delete Microsoft 365 event for booking "${booking.title}" in "${room.displayName}" (event ${booking.m365EventId}). Error: ${errMsg}`,
      );
      sendGraphFailureNotification(
        "delete",
        room.id,
        room.displayName,
        room.mailboxAddress,
        `Booking title: "${booking.title}"\nBooked by: ${booking.bookedByName} (${booking.bookedByEmail})\nStart: ${booking.startAt.toISOString()}\nEnd: ${booking.endAt.toISOString()}\nM365 Event ID: ${booking.m365EventId}`,
      ).catch(() => {});
      res.status(502).json({
        error: "Could not remove the Microsoft 365 calendar event. The booking has not been cancelled. Please try again or contact an administrator.",
      });
      return;
    }
  }

  await db.delete(bookingsTable).where(eq(bookingsTable.id, booking.id));

  if (room) {
    sendBookingNotifications(booking, room.displayName, "cancelled").catch(() => {});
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

  // Delete Graph events (fail-closed: if Graph event deletion fails, abort)
  for (const b of seriesBookings) {
    if (b.m365EventId) {
      const room = seriesRoomMap.get(b.roomId);
      if (room) {
        try {
          await deleteRoomEvent(room.mailboxAddress, b.m365EventId);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          await logGraphFailure(
            "delete",
            room.id,
            b.id,
            `Recurring series cancellation: failed to delete Microsoft 365 event for "${b.title}" in "${room.displayName}" (event ${b.m365EventId}). Error: ${errMsg}`,
          );
          sendGraphFailureNotification(
            "delete",
            room.id,
            room.displayName,
            room.mailboxAddress,
            `Recurring series cancellation failed.\nBooking title: "${b.title}"\nBooked by: ${b.bookedByName} (${b.bookedByEmail})\nStart: ${b.startAt.toISOString()}\nEnd: ${b.endAt.toISOString()}\nM365 Event ID: ${b.m365EventId}`,
          ).catch(() => {});
          res.status(502).json({
            error: "Could not remove one or more Microsoft 365 calendar events. The series has not been fully cancelled. Please try again or contact an administrator.",
          });
          return;
        }
      }
    }
  }

  const seriesIds = seriesBookings.map(b => b.id);
  await db.delete(bookingsTable).where(inArray(bookingsTable.id, seriesIds));

  req.log.info(
    { recurringGroupId: booking.recurringGroupId, cancelledCount: seriesIds.length, userId: user.id },
    "Recurring series cancelled",
  );
  res.sendStatus(204);
});

export default router;
