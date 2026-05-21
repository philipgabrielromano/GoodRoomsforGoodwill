import { Router } from "express";
import { eq, and, gte, lte, desc, inArray, isNull } from "drizzle-orm";
import { db, bookingsTable, roomsTable, adminContactsTable, settingsTable } from "@workspace/db";
import {
  CreateBookingBody,
  GetBookingParams,
  CancelBookingParams,
  ListBookingsResponse,
  ListUpcomingBookingsResponse,
  GetBookingResponse,
} from "@workspace/api-zod";
import { requireAuth, type AuthRequest } from "../middlewares/auth";
import { createRoomEvent, deleteRoomEvent, sendNotificationEmail, isGraphConfigured, getRoomCalendarEvents } from "../lib/graph";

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
    createdAt: b.createdAt.toISOString(),
  };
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

// POST /bookings — Create a booking
router.post("/bookings", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user!;
  const parsed = CreateBookingBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { roomId, startAt, endAt, title, seatsNeeded, setupConfig, notes } = parsed.data;

  // Load global settings and room in parallel
  const [[room], settingsRows] = await Promise.all([
    db.select().from(roomsTable).where(
      and(eq(roomsTable.id, roomId), eq(roomsTable.active, true)),
    ).limit(1),
    db.select().from(settingsTable).limit(1),
  ]);

  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  const settings = settingsRows[0];
  const start = new Date(startAt);
  const end = new Date(endAt);

  if (start >= end) {
    res.status(400).json({ error: "Start time must be before end time" });
    return;
  }

  const durationMs = end.getTime() - start.getTime();
  const durationMinutes = durationMs / 60000;

  // Enforce global booking window (how far ahead bookings are allowed)
  if (settings?.bookingWindowDays) {
    const maxStart = new Date(Date.now() + settings.bookingWindowDays * 24 * 60 * 60 * 1000);
    if (start > maxStart) {
      res.status(400).json({
        error: `Bookings can only be made up to ${settings.bookingWindowDays} days in advance`,
      });
      return;
    }
  }

  // Enforce minimum booking duration
  if (settings?.minBookingMinutes && durationMinutes < settings.minBookingMinutes) {
    res.status(400).json({
      error: `Minimum booking duration is ${settings.minBookingMinutes} minutes`,
    });
    return;
  }

  // Enforce maximum booking duration
  if (settings?.maxBookingMinutes && durationMinutes > settings.maxBookingMinutes) {
    res.status(400).json({
      error: `Maximum booking duration is ${settings.maxBookingMinutes} minutes`,
    });
    return;
  }

  if (seatsNeeded > room.capacity) {
    res.status(400).json({ error: `Room capacity is ${room.capacity} seats` });
    return;
  }

  // Effective buffer: room-specific, falling back to global default
  const effectiveBufferMinutes =
    room.bufferMinutes > 0
      ? room.bufferMinutes
      : (settings?.defaultBufferMinutes ?? 0);

  // Check for conflicts in local DB (including buffer time)
  const conflictingBookings = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.roomId, roomId),
      eq(bookingsTable.status, "confirmed"),
    ),
  );

  const bufferMs = effectiveBufferMinutes * 60 * 1000;

  for (const existing of conflictingBookings) {
    const existingStart = new Date(existing.startAt);
    const existingEnd = new Date(new Date(existing.endAt).getTime() + bufferMs);

    // New booking cannot start during another booking's buffer window
    // Also check if new booking's buffer window conflicts
    const newEndWithBuffer = new Date(end.getTime() + bufferMs);

    if (start < existingEnd && newEndWithBuffer > existingStart) {
      res.status(409).json({
        error: `Time slot conflicts with an existing booking. Note: ${room.bufferMinutes} minutes of setup time is required after each booking.`,
      });
      return;
    }
  }

  const graphEnabled = isGraphConfigured();
  const eventBody = `Booked via Room Booking system.\nSetup: ${setupConfig}\nSeats needed: ${seatsNeeded}${notes ? `\nNotes: ${notes}` : ""}`;

  // When Graph IS configured, first check the room's live calendar for conflicts,
  // then create the event — only persisting to DB if both succeed.
  let preCreatedEventId: string | null = null;
  if (graphEnabled) {
    // Query Graph with buffer-extended window: catch events whose post-meeting buffer
    // would overlap with the requested start, and events that start inside our buffer window.
    const bufferQueryStart = new Date(start.getTime() - bufferMs);
    const bufferQueryEnd = new Date(end.getTime() + bufferMs);

    let calendarEvents;
    try {
      calendarEvents = await getRoomCalendarEvents(
        room.mailboxAddress,
        bufferQueryStart.toISOString(),
        bufferQueryEnd.toISOString(),
      );
    } catch {
      // Fail closed: if Graph is configured but unreachable, block the booking
      res.status(503).json({
        error: "Unable to verify room calendar availability with Microsoft 365. Please try again shortly.",
      });
      return;
    }

    // Apply buffer logic: existing event [evStart, evEnd+buffer] must not overlap [start, end+buffer]
    const graphConflict = calendarEvents.some((ev) => {
      const evStart = new Date(ev.start.dateTime.endsWith("Z") ? ev.start.dateTime : ev.start.dateTime + "Z");
      const evEnd = new Date(ev.end.dateTime.endsWith("Z") ? ev.end.dateTime : ev.end.dateTime + "Z");
      const evEndWithBuffer = new Date(evEnd.getTime() + bufferMs);
      const newEndWithBuffer = new Date(end.getTime() + bufferMs);
      return start < evEndWithBuffer && newEndWithBuffer > evStart;
    });

    if (graphConflict) {
      res.status(409).json({
        error: `This time slot conflicts with an existing event in the room's Microsoft 365 calendar (including ${effectiveBufferMinutes} min buffer time).`,
      });
      return;
    }

    preCreatedEventId = await createRoomEvent(
      room.mailboxAddress,
      title,
      start.toISOString(),
      end.toISOString(),
      user.name,
      user.email,
      eventBody,
    );

    if (!preCreatedEventId) {
      res.status(502).json({
        error: "Failed to create calendar event on the room's Microsoft 365 mailbox. Please try again or contact support.",
      });
      return;
    }
  }

  // Persist the booking (Graph event already created when configured)
  const [booking] = await db.insert(bookingsTable).values({
    roomId,
    bookedByName: user.name,
    bookedByEmail: user.email,
    isTenantUser: user.isTenantUser,
    userId: user.isTenantUser ? null : Number(user.id),
    title,
    startAt: start,
    endAt: end,
    seatsNeeded,
    setupConfig,
    notes: notes ?? null,
    status: "confirmed",
    m365EventId: preCreatedEventId,
  }).returning();

  // Send admin notifications (async, don't block response)
  sendBookingNotifications(booking, room.displayName, "created").catch(() => {});

  const result = formatBooking(booking, room.displayName);
  req.log.info({ bookingId: booking.id, roomId, userId: user.id }, "Booking created");
  res.status(201).json(GetBookingResponse.parse(result));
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

  // Users can only see their own bookings (admins can see all)
  if (booking.bookedByEmail !== user.email && !user.isAdmin) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);
  const roomName = room?.displayName ?? "Unknown Room";

  res.json(GetBookingResponse.parse(formatBooking(booking, roomName)));
});

// DELETE /bookings/:id — Cancel a booking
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

  // Look up room before deletion (needed for Graph + notification)
  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, booking.roomId)).limit(1);

  // Delete from M365 calendar first — fail closed: if Graph is configured and
  // the deletion fails, do NOT remove the DB record (avoids orphaned calendar events).
  if (booking.m365EventId && room) {
    try {
      await deleteRoomEvent(room.mailboxAddress, booking.m365EventId);
    } catch {
      res.status(502).json({
        error: "Could not remove the Microsoft 365 calendar event. The booking has not been cancelled. Please try again or contact an administrator.",
      });
      return;
    }
  }

  // Hard-delete the booking record (only reached if Graph deletion succeeded or no event to delete)
  await db.delete(bookingsTable).where(eq(bookingsTable.id, booking.id));

  // Send admin notifications (fire-and-forget)
  if (room) {
    sendBookingNotifications(booking, room.displayName, "cancelled").catch(() => {});
  }

  req.log.info({ bookingId: booking.id, userId: user.id }, "Booking deleted");
  res.sendStatus(204);
});

export default router;
