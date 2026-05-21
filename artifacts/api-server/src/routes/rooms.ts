import { Router } from "express";
import { eq, ilike, or, and } from "drizzle-orm";
import { db, roomsTable, bookingsTable } from "@workspace/db";
import {
  GetRoomParams,
  GetRoomAvailabilityQueryParams,
  GetRoomStatsParams,
  SearchRoomsQueryParams,
  ListRoomsResponse,
  SearchRoomsResponse,
  GetRoomResponse,
  GetRoomAvailabilityResponse,
  GetRoomStatsResponse,
} from "@workspace/api-zod";
import { getRoomCalendarEvents, verifyRoomMailbox, isGraphConfigured } from "../lib/graph";

const router = Router();

function formatRoom(room: typeof roomsTable.$inferSelect) {
  return {
    id: room.id,
    displayName: room.displayName,
    mailboxAddress: room.mailboxAddress,
    capacity: room.capacity,
    bufferMinutes: room.bufferMinutes,
    active: room.active,
    floor: room.floor ?? null,
    building: room.building ?? null,
    description: room.description ?? null,
    setupOptions: room.setupOptions ?? [],
  };
}

// GET /rooms — List all active rooms
router.get("/rooms", async (_req, res): Promise<void> => {
  const rooms = await db.select().from(roomsTable).where(eq(roomsTable.active, true));
  res.json(ListRoomsResponse.parse(rooms.map(formatRoom)));
});

// GET /rooms/search — Search rooms (must be before /rooms/:id)
// When the query looks like an email address and Graph is configured, also verifies
// the mailbox against Microsoft Places and returns the result even if not in local DB.
router.get("/rooms/search", async (req, res): Promise<void> => {
  const parsed = SearchRoomsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { q } = parsed.data;
  const localRooms = await db.select().from(roomsTable).where(
    and(
      eq(roomsTable.active, true),
      or(
        ilike(roomsTable.displayName, `%${q}%`),
        ilike(roomsTable.mailboxAddress, `%${q}%`),
        ilike(roomsTable.building, `%${q}%`),
        ilike(roomsTable.floor, `%${q}%`),
      ),
    ),
  );

  const formatted = localRooms.map(formatRoom);

  // If query looks like an email and Graph is available, verify via Microsoft Places
  // and include the Graph result if not already in local DB.
  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.trim());
  if (looksLikeEmail && isGraphConfigured()) {
    const alreadyFound = formatted.some(
      r => r.mailboxAddress.toLowerCase() === q.trim().toLowerCase(),
    );
    if (!alreadyFound) {
      const place = await verifyRoomMailbox(q.trim());
      if (place) {
        // Return a synthetic room entry with the Graph-verified mailbox details
        formatted.push({
          id: -1,
          displayName: place.displayName,
          mailboxAddress: place.emailAddress,
          capacity: place.capacity ?? 0,
          bufferMinutes: 0,
          active: true,
          floor: null,
          building: null,
          description: "Found in Microsoft Places directory — not yet added to this system",
          setupOptions: [],
        });
      }
    }
  }

  res.json(SearchRoomsResponse.parse(formatted));
});

// GET /rooms/availability — Get room availability for a date
router.get("/rooms/availability", async (req, res): Promise<void> => {
  // Coerce date string → Date before Zod validation (query params are always strings)
  const rawQuery = {
    ...req.query,
    date: typeof req.query.date === "string" ? new Date(req.query.date) : req.query.date,
  };

  const parsed = GetRoomAvailabilityQueryParams.safeParse(rawQuery);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  // Re-extract date as a YYYY-MM-DD string for day boundary calculations
  const roomId = parsed.data.roomId;
  const dateStr = typeof req.query.date === "string" ? req.query.date : "";

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, roomId)).limit(1);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  // Build start/end of day in UTC
  const dayStart = new Date(`${dateStr}T00:00:00Z`);
  const dayEnd = new Date(`${dateStr}T23:59:59Z`);

  // 1. Get events from M365 Graph
  const graphEvents = await getRoomCalendarEvents(
    room.mailboxAddress,
    dayStart.toISOString(),
    dayEnd.toISOString(),
  );

  // 2. Get local bookings for this room/date as fallback / combined source
  const localBookings = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.roomId, roomId),
      eq(bookingsTable.status, "confirmed"),
    ),
  );

  const dayLocalBookings = localBookings.filter(b => {
    const bStart = new Date(b.startAt);
    return bStart >= dayStart && bStart <= dayEnd;
  });

  // Build blocked intervals from Graph events + local bookings
  interface BlockedSlot {
    start: Date;
    end: Date; // includes buffer
    bookingId?: number;
  }

  const blockedSlots: BlockedSlot[] = [];

  for (const ev of graphEvents) {
    const evStart = new Date(ev.start.dateTime + (ev.start.dateTime.endsWith("Z") ? "" : "Z"));
    const evEnd = new Date(ev.end.dateTime + (ev.end.dateTime.endsWith("Z") ? "" : "Z"));
    blockedSlots.push({
      start: evStart,
      end: new Date(evEnd.getTime() + room.bufferMinutes * 60 * 1000),
    });
  }

  for (const b of dayLocalBookings) {
    const bEnd = new Date(new Date(b.endAt).getTime() + room.bufferMinutes * 60 * 1000);
    blockedSlots.push({
      start: new Date(b.startAt),
      end: bEnd,
      bookingId: b.id,
    });
  }

  // Generate 30-minute time slots from 7am to 8pm
  const workStart = new Date(`${dateStr}T07:00:00Z`);
  const workEnd = new Date(`${dateStr}T20:00:00Z`);
  const slotDuration = 30 * 60 * 1000;

  const slots = [];
  let cursor = workStart.getTime();

  while (cursor + slotDuration <= workEnd.getTime()) {
    const slotStart = new Date(cursor);
    const slotEnd = new Date(cursor + slotDuration);

    const isBlocked = blockedSlots.some(b => {
      return slotStart < b.end && slotEnd > b.start;
    });

    const matchingBooking = dayLocalBookings.find(b => {
      const bStart = new Date(b.startAt);
      const bEnd = new Date(b.endAt);
      return slotStart >= bStart && slotEnd <= bEnd;
    });

    slots.push({
      start: slotStart.toISOString(),
      end: slotEnd.toISOString(),
      available: !isBlocked,
      bookingId: matchingBooking?.id ?? null,
    });

    cursor += slotDuration;
  }

  const response = GetRoomAvailabilityResponse.parse({
    roomId,
    date: new Date(dateStr),
    bufferMinutes: room.bufferMinutes,
    slots,
  });

  res.json(response);
});

// GET /rooms/:id/stats — Room booking stats
router.get("/rooms/:id/stats", async (req, res): Promise<void> => {
  const params = GetRoomStatsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const { id } = params.data;

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, id)).limit(1);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  const allBookings = await db.select().from(bookingsTable).where(
    and(eq(bookingsTable.roomId, id), eq(bookingsTable.status, "confirmed")),
  );

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const thisMonthBookings = allBookings.filter(b => new Date(b.startAt) >= startOfMonth);

  let totalMinutes = 0;
  const hourCounts: Record<number, number> = {};

  for (const b of allBookings) {
    const durMs = new Date(b.endAt).getTime() - new Date(b.startAt).getTime();
    totalMinutes += durMs / 60000;
    const hour = new Date(b.startAt).getUTCHours();
    hourCounts[hour] = (hourCounts[hour] ?? 0) + 1;
  }

  const avgDuration = allBookings.length > 0 ? totalMinutes / allBookings.length : 0;

  let peakHour: number | null = null;
  let maxCount = 0;
  for (const [hour, count] of Object.entries(hourCounts)) {
    if (count > maxCount) {
      maxCount = count;
      peakHour = Number(hour);
    }
  }

  const response = GetRoomStatsResponse.parse({
    roomId: id,
    totalBookings: allBookings.length,
    bookingsThisMonth: thisMonthBookings.length,
    averageDurationMinutes: avgDuration,
    peakHour,
  });

  res.json(response);
});

// GET /rooms/:id — Get a single room (must be after /rooms/search and /rooms/availability)
router.get("/rooms/:id", async (req, res): Promise<void> => {
  const params = GetRoomParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, params.data.id)).limit(1);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  res.json(GetRoomResponse.parse(formatRoom(room)));
});

export default router;
