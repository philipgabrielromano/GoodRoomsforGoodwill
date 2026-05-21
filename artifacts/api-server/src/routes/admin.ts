import { Router } from "express";
import { eq, isNull, count, gte, lte, and, inArray } from "drizzle-orm";
import { db, roomsTable, bookingsTable, adminContactsTable, brandingTable, settingsTable, usersTable } from "@workspace/db";
import {
  CreateAdminRoomBody,
  UpdateAdminRoomParams,
  UpdateAdminRoomBody,
  DeleteAdminRoomParams,
  CreateAdminContactBody,
  DeleteAdminContactParams,
  UpdateBrandingBody,
  UpdateGlobalSettingsBody,
  ListAdminRoomsResponse,
  UpdateAdminRoomResponse,
  ListAdminContactsResponse,
  GetBrandingResponse,
  UpdateBrandingResponse,
  GetGlobalSettingsResponse,
  UpdateGlobalSettingsResponse,
  GetAdminDashboardResponse,
  ListAdminUsersResponse,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin } from "../middlewares/auth";
import { verifyRoomMailbox, isGraphConfigured } from "../lib/graph";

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

// GET /admin/dashboard
router.get("/admin/dashboard", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
  const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [allRooms, totalUsers] = await Promise.all([
    db.select().from(roomsTable),
    db.select({ c: count() }).from(usersTable),
  ]);

  const [bookingsToday, bookingsThisWeek, upcomingBookings] = await Promise.all([
    db.select({ c: count() }).from(bookingsTable).where(
      and(
        eq(bookingsTable.status, "confirmed"),
        gte(bookingsTable.startAt, todayStart),
        lte(bookingsTable.startAt, todayEnd),
      ),
    ),
    db.select({ c: count() }).from(bookingsTable).where(
      and(
        eq(bookingsTable.status, "confirmed"),
        gte(bookingsTable.startAt, todayStart),
        lte(bookingsTable.startAt, weekEnd),
      ),
    ),
    db.select({ c: count() }).from(bookingsTable).where(
      and(
        eq(bookingsTable.status, "confirmed"),
        gte(bookingsTable.startAt, now),
      ),
    ),
  ]);

  const response = GetAdminDashboardResponse.parse({
    totalRooms: allRooms.length,
    activeRooms: allRooms.filter(r => r.active).length,
    bookingsToday: bookingsToday[0]?.c ?? 0,
    bookingsThisWeek: bookingsThisWeek[0]?.c ?? 0,
    upcomingBookings: upcomingBookings[0]?.c ?? 0,
    totalUsers: totalUsers[0]?.c ?? 0,
  });

  res.json(response);
});

// GET /admin/rooms/verify-mailbox?address= — Verify a room mailbox against MS Places
router.get("/admin/rooms/verify-mailbox", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const address = typeof req.query.address === "string" ? req.query.address.trim() : "";
  if (!address) {
    res.status(400).json({ error: "address query parameter is required" });
    return;
  }

  if (!isGraphConfigured()) {
    res.status(200).json({ verified: null, message: "Microsoft 365 is not configured — cannot verify mailbox" });
    return;
  }

  const place = await verifyRoomMailbox(address);
  if (place) {
    res.json({ verified: true, displayName: place.displayName, capacity: place.capacity ?? null });
  } else {
    res.json({ verified: false, message: "Address not found in Microsoft Places directory" });
  }
});

// GET /admin/rooms
router.get("/admin/rooms", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  const rooms = await db.select().from(roomsTable);
  res.json(ListAdminRoomsResponse.parse(rooms.map(formatRoom)));
});

// POST /admin/rooms
router.post("/admin/rooms", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateAdminRoomBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { displayName, mailboxAddress, capacity, bufferMinutes, active, floor, building, description, setupOptions } = parsed.data;

  const [room] = await db.insert(roomsTable).values({
    displayName,
    mailboxAddress,
    capacity: capacity ?? 10,
    bufferMinutes: bufferMinutes ?? 15,
    active: active ?? true,
    floor: floor ?? null,
    building: building ?? null,
    description: description ?? null,
    setupOptions: setupOptions ?? ["boardroom", "classroom", "u-shape", "theatre"],
  }).returning();

  req.log.info({ roomId: room.id }, "Room created");
  res.status(201).json(formatRoom(room));
});

// PUT /admin/rooms/:id
router.put("/admin/rooms/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = UpdateAdminRoomParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const parsed = UpdateAdminRoomBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const updateData: Partial<typeof roomsTable.$inferInsert> = {};
  const d = parsed.data;
  if (d.displayName != null) updateData.displayName = d.displayName;
  if (d.mailboxAddress != null) updateData.mailboxAddress = d.mailboxAddress;
  if (d.capacity != null) updateData.capacity = d.capacity;
  if (d.bufferMinutes != null) updateData.bufferMinutes = d.bufferMinutes;
  if (d.active != null) updateData.active = d.active;
  if ("floor" in d) updateData.floor = d.floor ?? null;
  if ("building" in d) updateData.building = d.building ?? null;
  if ("description" in d) updateData.description = d.description ?? null;
  if (d.setupOptions != null) updateData.setupOptions = d.setupOptions;

  const [updated] = await db.update(roomsTable)
    .set(updateData)
    .where(eq(roomsTable.id, params.data.id))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  res.json(UpdateAdminRoomResponse.parse(formatRoom(updated)));
});

// DELETE /admin/rooms/:id
router.delete("/admin/rooms/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = DeleteAdminRoomParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [deleted] = await db.delete(roomsTable).where(eq(roomsTable.id, params.data.id)).returning();
  if (!deleted) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  req.log.info({ roomId: params.data.id }, "Room deleted");
  res.sendStatus(204);
});

// GET /admin/contacts
router.get("/admin/contacts", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  const contacts = await db.select().from(adminContactsTable);
  const formatted = contacts.map(c => ({
    id: c.id,
    name: c.name,
    email: c.email,
    roomId: c.roomId ?? null,
    createdAt: c.createdAt.toISOString(),
  }));
  res.json(ListAdminContactsResponse.parse(formatted));
});

// POST /admin/contacts
router.post("/admin/contacts", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateAdminContactBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const [contact] = await db.insert(adminContactsTable).values({
    name: parsed.data.name,
    email: parsed.data.email,
    roomId: parsed.data.roomId ?? null,
  }).returning();

  const formatted = {
    id: contact.id,
    name: contact.name,
    email: contact.email,
    roomId: contact.roomId ?? null,
    createdAt: contact.createdAt.toISOString(),
  };

  res.status(201).json(formatted);
});

// DELETE /admin/contacts/:id
router.delete("/admin/contacts/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = DeleteAdminContactParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [deleted] = await db.delete(adminContactsTable).where(eq(adminContactsTable.id, params.data.id)).returning();
  if (!deleted) {
    res.status(404).json({ error: "Contact not found" });
    return;
  }

  res.sendStatus(204);
});

// GET /admin/branding (public — needed for app theming)
router.get("/admin/branding", async (_req, res): Promise<void> => {
  let [branding] = await db.select().from(brandingTable).limit(1);

  if (!branding) {
    [branding] = await db.insert(brandingTable).values({
      appName: "Room Booking",
      primaryColor: "221 83% 53%",
      accentColor1: "142 71% 45%",
      accentColor2: "38 92% 50%",
      logoUrl: null,
    }).returning();
  }

  res.json(GetBrandingResponse.parse({
    appName: branding.appName,
    primaryColor: branding.primaryColor,
    accentColor1: branding.accentColor1,
    accentColor2: branding.accentColor2,
    logoUrl: branding.logoUrl ?? null,
  }));
});

// PUT /admin/branding
router.put("/admin/branding", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpdateBrandingBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  let [existing] = await db.select().from(brandingTable).limit(1);

  const updateData: Partial<typeof brandingTable.$inferInsert> = {};
  const d = parsed.data;
  if (d.appName != null) updateData.appName = d.appName;
  if (d.primaryColor != null) updateData.primaryColor = d.primaryColor;
  if (d.accentColor1 != null) updateData.accentColor1 = d.accentColor1;
  if (d.accentColor2 != null) updateData.accentColor2 = d.accentColor2;
  if ("logoUrl" in d) updateData.logoUrl = d.logoUrl ?? null;

  let updated;
  if (existing) {
    [updated] = await db.update(brandingTable).set(updateData).where(eq(brandingTable.id, existing.id)).returning();
  } else {
    [updated] = await db.insert(brandingTable).values({
      appName: d.appName ?? "Room Booking",
      primaryColor: d.primaryColor ?? "221 83% 53%",
      accentColor1: d.accentColor1 ?? "142 71% 45%",
      accentColor2: d.accentColor2 ?? "38 92% 50%",
      logoUrl: d.logoUrl ?? null,
    }).returning();
  }

  res.json(UpdateBrandingResponse.parse({
    appName: updated.appName,
    primaryColor: updated.primaryColor,
    accentColor1: updated.accentColor1,
    accentColor2: updated.accentColor2,
    logoUrl: updated.logoUrl ?? null,
  }));
});

// GET /admin/settings
router.get("/admin/settings", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  let [settings] = await db.select().from(settingsTable).limit(1);

  if (!settings) {
    [settings] = await db.insert(settingsTable).values({
      defaultBufferMinutes: 15,
      bookingWindowDays: 60,
      minBookingMinutes: 30,
      maxBookingMinutes: 480,
    }).returning();
  }

  res.json(GetGlobalSettingsResponse.parse({
    defaultBufferMinutes: settings.defaultBufferMinutes,
    bookingWindowDays: settings.bookingWindowDays,
    minBookingMinutes: settings.minBookingMinutes,
    maxBookingMinutes: settings.maxBookingMinutes,
  }));
});

// PUT /admin/settings
router.put("/admin/settings", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpdateGlobalSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  let [existing] = await db.select().from(settingsTable).limit(1);

  const updateData: Partial<typeof settingsTable.$inferInsert> = {};
  const d = parsed.data;
  if (d.defaultBufferMinutes != null) updateData.defaultBufferMinutes = d.defaultBufferMinutes;
  if (d.bookingWindowDays != null) updateData.bookingWindowDays = d.bookingWindowDays;
  if (d.minBookingMinutes != null) updateData.minBookingMinutes = d.minBookingMinutes;
  if (d.maxBookingMinutes != null) updateData.maxBookingMinutes = d.maxBookingMinutes;

  let updated;
  if (existing) {
    [updated] = await db.update(settingsTable).set(updateData).where(eq(settingsTable.id, existing.id)).returning();
  } else {
    [updated] = await db.insert(settingsTable).values({
      defaultBufferMinutes: d.defaultBufferMinutes ?? 15,
      bookingWindowDays: d.bookingWindowDays ?? 60,
      minBookingMinutes: d.minBookingMinutes ?? 30,
      maxBookingMinutes: d.maxBookingMinutes ?? 480,
    }).returning();
  }

  res.json(UpdateGlobalSettingsResponse.parse({
    defaultBufferMinutes: updated.defaultBufferMinutes,
    bookingWindowDays: updated.bookingWindowDays,
    minBookingMinutes: updated.minBookingMinutes,
    maxBookingMinutes: updated.maxBookingMinutes,
  }));
});

// GET /admin/users
router.get("/admin/users", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  const users = await db.select().from(usersTable);
  const formatted = users.map(u => ({
    id: u.id,
    name: u.name,
    email: u.email,
    company: u.company,
    phone: u.phone ?? null,
    createdAt: u.createdAt.toISOString(),
  }));
  res.json(ListAdminUsersResponse.parse(formatted));
});

export default router;
