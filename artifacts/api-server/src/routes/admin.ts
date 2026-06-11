import { Router } from "express";
import { eq, count, gte, lte, and, inArray, isNotNull, isNull, desc } from "drizzle-orm";
import { db, roomsTable, bookingsTable, adminContactsTable, brandingTable, settingsTable, usersTable, graphFailureLogsTable } from "@workspace/db";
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
  ListAdminBookingsResponse,
  CancelAdminSeriesParams,
  ListAdminGraphFailuresResponse,
  ListAdminGraphFailuresQueryParams,
  AcknowledgeAdminGraphFailureParams,
  AcknowledgeAdminGraphFailureResponse,
  UnacknowledgeAdminGraphFailureParams,
  UnacknowledgeAdminGraphFailureResponse,
  ReconcileBrandingLogosResponse,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { verifyRoomMailbox, isGraphConfigured, getToken, deleteRoomEvent, sendNotificationEmail } from "../lib/graph";
import { logger } from "../lib/logger";
import { syncRoomsFromM365, RoomSyncGraphError, RoomSyncNotConfiguredError } from "../lib/roomSync";
import { syncBookingsFromM365, BookingSyncNotConfiguredError } from "../lib/bookingSync";
import { objectStorageClient } from "../lib/objectStorage";
import { randomUUID } from "crypto";

const router = Router();

function formatRoom(room: typeof roomsTable.$inferSelect) {
  return {
    id: room.id,
    displayName: room.displayName,
    mailboxAddress: room.mailboxAddress,
    capacity: room.capacity,
    bufferMinutes: room.bufferMinutes,
    active: room.active,
    guestBookable: room.guestBookable,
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

  const [bookingsToday, bookingsThisWeek, upcomingBookings, recurringBookings] = await Promise.all([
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
    db.select({ c: count() }).from(bookingsTable).where(
      and(
        eq(bookingsTable.status, "confirmed"),
        gte(bookingsTable.startAt, now),
        isNotNull(bookingsTable.recurringGroupId),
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
    recurringBookings: recurringBookings[0]?.c ?? 0,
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

// POST /admin/rooms/sync-from-m365 — Reconcile local rooms with M365 tenant rooms
// Body: { dryRun?: boolean } — when true, only returns the plan without applying any changes.
router.post("/admin/rooms/sync-from-m365", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const dryRun = !!(req.body && typeof req.body === "object" && (req.body as { dryRun?: unknown }).dryRun === true);
  try {
    const result = await syncRoomsFromM365({ dryRun });
    res.json(result);
  } catch (err) {
    if (err instanceof RoomSyncNotConfiguredError) {
      res.status(503).json({ error: err.message });
      return;
    }
    if (err instanceof RoomSyncGraphError) {
      req.log.error({ err }, "Failed to list rooms from Microsoft Graph");
      res.status(502).json({
        error: err.message,
        graphStatus: err.graphStatus,
        graphDetail: err.graphDetail,
      });
      return;
    }
    req.log.error({ err }, "Failed to apply M365 room sync");
    res.status(500).json({
      error: "Failed to apply sync changes. Some changes may have been applied — refresh to see current state.",
    });
  }
});

// POST /admin/bookings/sync-from-m365 — Import bookings created directly in
// Outlook/M365 into the app (and mirror their deletions). Includes a 30-day
// past backfill in addition to the forward window.
router.post("/admin/bookings/sync-from-m365", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  try {
    const result = await syncBookingsFromM365({ pastDays: 30 });
    res.json(result);
  } catch (err) {
    if (err instanceof BookingSyncNotConfiguredError) {
      res.status(503).json({ error: err.message });
      return;
    }
    req.log.error({ err }, "Failed to sync bookings from Microsoft 365");
    res.status(500).json({
      error: "Failed to sync bookings from Microsoft 365. Some changes may have been applied — refresh to see current state.",
    });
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

  const { displayName, mailboxAddress, capacity, bufferMinutes, active, guestBookable, floor, building, description, setupOptions } = parsed.data;

  const [room] = await db.insert(roomsTable).values({
    displayName,
    mailboxAddress,
    capacity: capacity ?? 10,
    bufferMinutes: bufferMinutes ?? 15,
    active: active ?? true,
    guestBookable: guestBookable ?? true,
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
  if (d.guestBookable != null) updateData.guestBookable = d.guestBookable;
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
      appName: "GoodRooms",
      primaryColor: "221 83% 53%",
      accentColor1: "142 71% 45%",
      accentColor2: "38 92% 50%",
      backgroundColor: "40 20% 97%",
      logoUrl: null,
    }).returning();
  }

  res.json(GetBrandingResponse.parse({
    appName: branding.appName,
    primaryColor: branding.primaryColor,
    accentColor1: branding.accentColor1,
    accentColor2: branding.accentColor2,
    backgroundColor: branding.backgroundColor,
    logoUrl: branding.logoUrl ?? null,
  }));
});

// HSL like "221 83% 53%" — H 0-360, S/L 0-100
const HSL_RE = /^\s*(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%\s*$/;
function isValidHsl(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = HSL_RE.exec(v);
  if (!m) return false;
  const h = Number(m[1]), s = Number(m[2]), l = Number(m[3]);
  return h >= 0 && h <= 360 && s >= 0 && s <= 100 && l >= 0 && l <= 100;
}

// PUT /admin/branding
router.put("/admin/branding", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = UpdateBrandingBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const d = parsed.data;
  for (const key of ["primaryColor", "accentColor1", "accentColor2", "backgroundColor"] as const) {
    const v = d[key];
    if (v != null && !isValidHsl(v)) {
      res.status(400).json({ error: `${key} must be an HSL string like "221 83% 53%" (H 0-360, S/L 0-100%)` });
      return;
    }
  }

  let [existing] = await db.select().from(brandingTable).limit(1);

  const updateData: Partial<typeof brandingTable.$inferInsert> = {};
  if (d.appName != null) updateData.appName = d.appName;
  if (d.primaryColor != null) updateData.primaryColor = d.primaryColor;
  if (d.accentColor1 != null) updateData.accentColor1 = d.accentColor1;
  if (d.accentColor2 != null) updateData.accentColor2 = d.accentColor2;
  if (d.backgroundColor != null) updateData.backgroundColor = d.backgroundColor;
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
      backgroundColor: d.backgroundColor ?? "40 20% 97%",
      logoUrl: d.logoUrl ?? null,
    }).returning();
  }

  res.json(UpdateBrandingResponse.parse({
    appName: updated.appName,
    primaryColor: updated.primaryColor,
    accentColor1: updated.accentColor1,
    accentColor2: updated.accentColor2,
    backgroundColor: updated.backgroundColor,
    logoUrl: updated.logoUrl ?? null,
  }));
});

// Logo upload (base64 JSON — see route handler for why not multipart)
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/jpg", "image/svg+xml", "image/webp"]);
const LOGO_EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/svg+xml": "svg",
  "image/webp": "webp",
};

// Strict base64: only valid alphabet, correct padding, length a multiple of 4.
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
function isStrictBase64(s: string): boolean {
  return s.length > 0 && s.length % 4 === 0 && BASE64_RE.test(s);
}

// Verify the decoded bytes actually match the declared image type, so a wrong
// or corrupted payload can't be stored as a valid logo.
function bufferMatchesMime(buf: Buffer, mime: string): boolean {
  switch (mime) {
    case "image/png":
      return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case "image/jpeg":
    case "image/jpg":
      return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case "image/webp":
      return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
    case "image/svg+xml":
      return /<svg[\s>]/i.test(buf.toString("utf8", 0, Math.min(buf.length, 2048)));
    default:
      return false;
  }
}

function getBrandingBucketAndPrefix(): { bucketName: string; prefix: string } {
  const privateDir = process.env.PRIVATE_OBJECT_DIR;
  if (!privateDir) {
    throw new Error("PRIVATE_OBJECT_DIR not set");
  }
  const trimmed = privateDir.startsWith("/") ? privateDir.slice(1) : privateDir;
  const parts = trimmed.split("/");
  const bucketName = parts[0];
  const dirPath = parts.slice(1).join("/");
  const prefix = dirPath ? `${dirPath}/branding` : "branding";
  return { bucketName, prefix };
}

async function deleteExistingLogoIfAny(currentLogoUrl: string | null | undefined): Promise<void> {
  if (!currentLogoUrl) return;
  const match = currentLogoUrl.match(/\/api\/admin\/branding\/logo\/([^/?#]+)$/);
  if (!match) return;
  const filename = match[1];
  try {
    const { bucketName, prefix } = getBrandingBucketAndPrefix();
    await objectStorageClient.bucket(bucketName).file(`${prefix}/${filename}`).delete({ ignoreNotFound: true });
  } catch (err) {
    // best-effort cleanup; log via req.log handled by caller if needed
    console.warn("Failed to delete previous logo object", err);
  }
}

// POST /admin/branding/logo
// Accepts the image as base64 inside a JSON body — either a data URL
// ("data:image/png;base64,...") or a bare base64 string plus `contentType`.
// We deliberately avoid multipart/form-data: the Replit deployment edge WAF
// inspects request bodies and blocks raw binary/image uploads (multipart or
// octet-stream) with a 403 before they reach the app. Base64-in-JSON is plain
// ASCII and passes the WAF. The larger body limit for this route is configured
// in app.ts.
router.post(
  "/admin/branding/logo",
  requireAuth,
  requireAdmin,
  async (req, res): Promise<void> => {
    const body = req.body as { data?: unknown; contentType?: unknown; filename?: unknown };
    const rawData = typeof body?.data === "string" ? body.data : "";
    let mime = typeof body?.contentType === "string" ? body.contentType.toLowerCase() : "";

    if (!rawData) {
      res.status(400).json({ error: "No image data provided." });
      return;
    }

    // Support both a base64 data URL and a bare base64 payload. A data URL must
    // be explicitly base64-encoded (FileReader.readAsDataURL always is).
    let base64 = rawData;
    const dataUrlMatch = rawData.match(/^data:([^;,]+);base64,(.*)$/s);
    if (rawData.startsWith("data:")) {
      if (!dataUrlMatch) {
        res.status(400).json({ error: "Invalid image data." });
        return;
      }
      mime = (dataUrlMatch[1] || mime).toLowerCase();
      base64 = dataUrlMatch[2] ?? "";
    }

    if (!LOGO_ALLOWED_MIME.has(mime)) {
      res.status(400).json({ error: "Unsupported file type. Use PNG, JPEG, SVG, or WebP." });
      return;
    }

    if (!isStrictBase64(base64)) {
      res.status(400).json({ error: "Invalid image data." });
      return;
    }

    const buffer = Buffer.from(base64, "base64");
    if (buffer.length === 0) {
      res.status(400).json({ error: "Invalid or empty image data." });
      return;
    }
    if (buffer.length > LOGO_MAX_BYTES) {
      res.status(413).json({ error: `Logo is too large. Maximum size is ${Math.round(LOGO_MAX_BYTES / 1024 / 1024)} MB.` });
      return;
    }
    if (!bufferMatchesMime(buffer, mime)) {
      res.status(400).json({ error: "File content does not match the declared image type." });
      return;
    }

    const ext = LOGO_EXT_BY_MIME[mime] || "bin";
    const filename = `${randomUUID()}.${ext}`;
    const { bucketName, prefix } = getBrandingBucketAndPrefix();
    const objectName = `${prefix}/${filename}`;

    try {
      await objectStorageClient
        .bucket(bucketName)
        .file(objectName)
        .save(buffer, {
          contentType: mime,
          resumable: false,
        });
    } catch (err) {
      req.log?.error({ err }, "Failed to upload logo to object storage");
      res.status(500).json({ error: "Failed to store logo." });
      return;
    }

    const logoUrl = `/api/admin/branding/logo/${filename}`;

    const [existing] = await db.select().from(brandingTable).limit(1);
    await deleteExistingLogoIfAny(existing?.logoUrl ?? null);

    let updated;
    if (existing) {
      [updated] = await db.update(brandingTable).set({ logoUrl }).where(eq(brandingTable.id, existing.id)).returning();
    } else {
      [updated] = await db.insert(brandingTable).values({
        appName: "GoodRooms",
        primaryColor: "221 83% 53%",
        accentColor1: "142 71% 45%",
        accentColor2: "38 92% 50%",
        backgroundColor: "40 20% 97%",
        logoUrl,
      }).returning();
    }

    res.json(UpdateBrandingResponse.parse({
      appName: updated.appName,
      primaryColor: updated.primaryColor,
      accentColor1: updated.accentColor1,
      accentColor2: updated.accentColor2,
      backgroundColor: updated.backgroundColor,
      logoUrl: updated.logoUrl ?? null,
    }));
  },
);

// DELETE /admin/branding/logo
router.delete("/admin/branding/logo", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  const [existing] = await db.select().from(brandingTable).limit(1);
  await deleteExistingLogoIfAny(existing?.logoUrl ?? null);

  let updated = existing;
  if (existing) {
    [updated] = await db.update(brandingTable).set({ logoUrl: null }).where(eq(brandingTable.id, existing.id)).returning();
  }

  if (!updated) {
    res.status(204).end();
    return;
  }

  res.json(UpdateBrandingResponse.parse({
    appName: updated.appName,
    primaryColor: updated.primaryColor,
    accentColor1: updated.accentColor1,
    accentColor2: updated.accentColor2,
    backgroundColor: updated.backgroundColor,
    logoUrl: updated.logoUrl ?? null,
  }));
});

// POST /admin/branding/logo/reconcile — delete orphan logo files in object storage
router.post("/admin/branding/logo/reconcile", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  let bucketName: string;
  let prefix: string;
  try {
    ({ bucketName, prefix } = getBrandingBucketAndPrefix());
  } catch (err) {
    req.log?.error({ err }, "Branding storage not configured");
    res.status(500).json({ error: "Object storage is not configured." });
    return;
  }

  const [branding] = await db.select().from(brandingTable).limit(1);
  let currentFilename: string | null = null;
  if (branding?.logoUrl) {
    const match = branding.logoUrl.match(/\/api\/admin\/branding\/logo\/([^/?#]+)$/);
    if (match) currentFilename = match[1];
  }

  let files: { name: string }[];
  try {
    const [rawFiles] = await objectStorageClient
      .bucket(bucketName)
      .getFiles({ prefix: `${prefix}/` });
    files = rawFiles.map((f) => ({ name: f.name }));
  } catch (err) {
    req.log?.error({ err }, "Failed to list branding objects");
    res.status(500).json({ error: "Failed to list branding objects." });
    return;
  }

  const removedKeys: string[] = [];
  for (const f of files) {
    const filename = f.name.slice(prefix.length + 1);
    if (!filename || filename.includes("/")) continue; // skip nested or the prefix itself
    if (currentFilename && filename === currentFilename) continue;
    try {
      await objectStorageClient.bucket(bucketName).file(f.name).delete({ ignoreNotFound: true });
      removedKeys.push(filename);
    } catch (err) {
      req.log?.warn({ err, object: f.name }, "Failed to delete orphan branding object");
    }
  }

  const eligible = files.filter((f) => {
    const filename = f.name.slice(prefix.length + 1);
    return filename && !filename.includes("/");
  });

  req.log?.info(
    { scanned: eligible.length, removed: removedKeys.length, removedKeys, currentFilename },
    "Reconciled branding logo storage",
  );

  res.json(
    ReconcileBrandingLogosResponse.parse({
      scanned: eligible.length,
      removed: removedKeys.length,
      removedKeys,
    }),
  );
});

// GET /admin/branding/logo/:filename — public (served to all viewers, including unauthenticated)
router.get("/admin/branding/logo/:filename", async (req, res): Promise<void> => {
  const { filename } = req.params;
  if (!/^[A-Za-z0-9_-]+\.(png|jpg|jpeg|svg|webp)$/i.test(filename)) {
    res.status(400).json({ error: "Invalid filename" });
    return;
  }

  try {
    const { bucketName, prefix } = getBrandingBucketAndPrefix();
    const file = objectStorageClient.bucket(bucketName).file(`${prefix}/${filename}`);
    const [exists] = await file.exists();
    if (!exists) {
      res.status(404).json({ error: "Logo not found" });
      return;
    }
    const [metadata] = await file.getMetadata();
    res.setHeader("Content-Type", (metadata.contentType as string) || "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=300");
    file.createReadStream()
      .on("error", (err) => {
        req.log?.error({ err }, "Error streaming logo");
        if (!res.headersSent) res.status(500).end();
      })
      .pipe(res);
  } catch (err) {
    req.log?.error({ err }, "Failed to serve logo");
    if (!res.headersSent) res.status(500).json({ error: "Failed to serve logo" });
  }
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

// GET /admin/bookings
router.get("/admin/bookings", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  const bookings = await db
    .select({
      id: bookingsTable.id,
      roomId: bookingsTable.roomId,
      roomName: roomsTable.displayName,
      title: bookingsTable.title,
      startAt: bookingsTable.startAt,
      endAt: bookingsTable.endAt,
      status: bookingsTable.status,
      bookedByName: bookingsTable.bookedByName,
      bookedByEmail: bookingsTable.bookedByEmail,
      seatsNeeded: bookingsTable.seatsNeeded,
      setupConfig: bookingsTable.setupConfig,
      beverageFoodTables: bookingsTable.beverageFoodTables,
      equipment: bookingsTable.equipment,
      refreshments: bookingsTable.refreshments,
      notes: bookingsTable.notes,
      recurringGroupId: bookingsTable.recurringGroupId,
      source: bookingsTable.source,
      createdAt: bookingsTable.createdAt,
    })
    .from(bookingsTable)
    .leftJoin(roomsTable, eq(bookingsTable.roomId, roomsTable.id))
    .orderBy(bookingsTable.startAt);

  // Compute series counts for recurring groups
  const groupIds = [...new Set(bookings.filter(b => b.recurringGroupId).map(b => b.recurringGroupId!))];
  const seriesCountMap = new Map<string, number>();
  if (groupIds.length > 0) {
    const counts = await db
      .select({
        recurringGroupId: bookingsTable.recurringGroupId,
        c: count(),
      })
      .from(bookingsTable)
      .where(
        and(
          inArray(bookingsTable.recurringGroupId, groupIds),
          eq(bookingsTable.status, "confirmed"),
        ),
      )
      .groupBy(bookingsTable.recurringGroupId);
    for (const row of counts) {
      if (row.recurringGroupId) seriesCountMap.set(row.recurringGroupId, row.c);
    }
  }

  const formatted = bookings.map(b => ({
    id: b.id,
    roomId: b.roomId,
    roomName: b.roomName ?? "Unknown Room",
    title: b.title,
    startAt: b.startAt.toISOString(),
    endAt: b.endAt.toISOString(),
    status: b.status,
    bookedByName: b.bookedByName,
    bookedByEmail: b.bookedByEmail,
    seatsNeeded: b.seatsNeeded,
    setupConfig: b.setupConfig ?? undefined,
    beverageFoodTables: b.beverageFoodTables ?? undefined,
    equipment: b.equipment ?? undefined,
    refreshments: b.refreshments ?? undefined,
    notes: b.notes ?? null,
    recurringGroupId: b.recurringGroupId ?? null,
    source: b.source,
    seriesCount: b.recurringGroupId ? seriesCountMap.get(b.recurringGroupId) : undefined,
    createdAt: b.createdAt.toISOString(),
  }));

  res.json(ListAdminBookingsResponse.parse(formatted));
});

// DELETE /admin/bookings/series/:groupId
router.delete("/admin/bookings/series/:groupId", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = CancelAdminSeriesParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const { groupId } = params.data;
  const now = new Date();

  const seriesBookings = await db.select().from(bookingsTable).where(
    and(
      eq(bookingsTable.recurringGroupId, groupId),
      eq(bookingsTable.status, "confirmed"),
      gte(bookingsTable.startAt, now),
    ),
  );

  if (seriesBookings.length === 0) {
    res.status(404).json({ error: "No future confirmed bookings found in this series." });
    return;
  }

  // Load rooms for Graph cleanup
  const roomIds = [...new Set(seriesBookings.map(b => b.roomId))];
  const rooms = await db.select().from(roomsTable).where(inArray(roomsTable.id, roomIds));
  const roomMap = new Map(rooms.map(r => [r.id, r]));

  // Delete Graph calendar events if configured
  for (const b of seriesBookings) {
    if (b.m365EventId) {
      const room = roomMap.get(b.roomId);
      if (room) {
        try {
          await deleteRoomEvent(room.mailboxAddress, b.m365EventId);
        } catch {
          res.status(502).json({
            error: "Could not remove one or more Microsoft 365 calendar events. The series was not cancelled. Please try again or contact an administrator.",
          });
          return;
        }
      }
    }
  }

  const bookingIds = seriesBookings.map(b => b.id);
  await db.update(bookingsTable)
    .set({ status: "cancelled" })
    .where(inArray(bookingsTable.id, bookingIds));

  req.log.info({ groupId, count: bookingIds.length }, "Admin cancelled recurring series");
  res.sendStatus(204);
});

// GET /admin/m365-status
//
// Probes only whether we can acquire an app token for Microsoft Graph. We
// intentionally do not call a specific Graph endpoint here because doing so
// would force every tenant to grant that endpoint's permission (e.g.
// /organization needs Organization.Read.All) just to light up this status.
// Per-feature endpoints (room sync, calendar create, etc.) surface their own
// 403s with clear messages when their specific permission is missing.
router.get("/admin/m365-status", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  if (!isGraphConfigured()) {
    res.json({ status: "not_configured", message: "Microsoft 365 credentials are not set." });
    return;
  }

  try {
    await getToken();
    res.json({ status: "connected" });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    res.json({ status: "error", message: message.slice(0, 200) });
  }
});

// GET /admin/graph-failures — Recent Microsoft 365 calendar sync failures
router.get("/admin/graph-failures", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsedQuery = ListAdminGraphFailuresQueryParams.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: parsedQuery.error.message });
    return;
  }
  const { roomId, operation, includeAcknowledged } = parsedQuery.data;

  // Prune entries older than 30 days
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  await db.delete(graphFailureLogsTable).where(lte(graphFailureLogsTable.createdAt, cutoff));

  const conditions = [];
  if (roomId != null) conditions.push(eq(graphFailureLogsTable.roomId, roomId));
  if (operation) conditions.push(eq(graphFailureLogsTable.operation, operation));
  if (!includeAcknowledged) {
    // "Unresolved" means neither admin-acknowledged nor auto-resolved by the
    // background retry worker.
    conditions.push(isNull(graphFailureLogsTable.acknowledgedAt));
    conditions.push(isNull(graphFailureLogsTable.resolvedAt));
  }

  const rows = await db
    .select({
      id: graphFailureLogsTable.id,
      operation: graphFailureLogsTable.operation,
      roomId: graphFailureLogsTable.roomId,
      roomName: roomsTable.displayName,
      bookingId: graphFailureLogsTable.bookingId,
      errorMessage: graphFailureLogsTable.errorMessage,
      createdAt: graphFailureLogsTable.createdAt,
      acknowledgedAt: graphFailureLogsTable.acknowledgedAt,
      acknowledgedByEmail: graphFailureLogsTable.acknowledgedByEmail,
    })
    .from(graphFailureLogsTable)
    .leftJoin(roomsTable, eq(graphFailureLogsTable.roomId, roomsTable.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(graphFailureLogsTable.createdAt))
    .limit(200);

  const formatted = rows.map(r => ({
    id: r.id,
    operation: r.operation,
    roomId: r.roomId ?? null,
    roomName: r.roomName ?? null,
    bookingId: r.bookingId ?? null,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt.toISOString(),
    acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
    acknowledgedByEmail: r.acknowledgedByEmail ?? null,
  }));

  res.json(ListAdminGraphFailuresResponse.parse(formatted));
});

function formatGraphFailureRow(r: {
  id: number;
  operation: string;
  roomId: number | null;
  roomName: string | null;
  bookingId: number | null;
  errorMessage: string;
  createdAt: Date;
  acknowledgedAt: Date | null;
  acknowledgedByEmail: string | null;
}) {
  return {
    id: r.id,
    operation: r.operation,
    roomId: r.roomId ?? null,
    roomName: r.roomName ?? null,
    bookingId: r.bookingId ?? null,
    errorMessage: r.errorMessage,
    createdAt: r.createdAt.toISOString(),
    acknowledgedAt: r.acknowledgedAt ? r.acknowledgedAt.toISOString() : null,
    acknowledgedByEmail: r.acknowledgedByEmail ?? null,
  };
}

async function fetchGraphFailureById(id: number) {
  const [row] = await db
    .select({
      id: graphFailureLogsTable.id,
      operation: graphFailureLogsTable.operation,
      roomId: graphFailureLogsTable.roomId,
      roomName: roomsTable.displayName,
      bookingId: graphFailureLogsTable.bookingId,
      errorMessage: graphFailureLogsTable.errorMessage,
      createdAt: graphFailureLogsTable.createdAt,
      acknowledgedAt: graphFailureLogsTable.acknowledgedAt,
      acknowledgedByEmail: graphFailureLogsTable.acknowledgedByEmail,
    })
    .from(graphFailureLogsTable)
    .leftJoin(roomsTable, eq(graphFailureLogsTable.roomId, roomsTable.id))
    .where(eq(graphFailureLogsTable.id, id))
    .limit(1);
  return row ?? null;
}

// POST /admin/graph-failures/:id/acknowledge
router.post("/admin/graph-failures/:id/acknowledge", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = AcknowledgeAdminGraphFailureParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [updated] = await db
    .update(graphFailureLogsTable)
    .set({
      acknowledgedAt: new Date(),
      acknowledgedByEmail: (req as AuthRequest).user?.email ?? null,
    })
    .where(eq(graphFailureLogsTable.id, params.data.id))
    .returning({ id: graphFailureLogsTable.id });

  if (!updated) {
    res.status(404).json({ error: "Failure entry not found" });
    return;
  }

  const row = await fetchGraphFailureById(updated.id);
  if (!row) {
    res.status(404).json({ error: "Failure entry not found" });
    return;
  }

  res.json(AcknowledgeAdminGraphFailureResponse.parse(formatGraphFailureRow(row)));
});

// POST /admin/graph-failures/:id/unacknowledge
router.post("/admin/graph-failures/:id/unacknowledge", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const params = UnacknowledgeAdminGraphFailureParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [updated] = await db
    .update(graphFailureLogsTable)
    .set({ acknowledgedAt: null, acknowledgedByEmail: null })
    .where(eq(graphFailureLogsTable.id, params.data.id))
    .returning({ id: graphFailureLogsTable.id });

  if (!updated) {
    res.status(404).json({ error: "Failure entry not found" });
    return;
  }

  const row = await fetchGraphFailureById(updated.id);
  if (!row) {
    res.status(404).json({ error: "Failure entry not found" });
    return;
  }

  res.json(UnacknowledgeAdminGraphFailureResponse.parse(formatGraphFailureRow(row)));
});

function formatGuestUser(u: typeof usersTable.$inferSelect) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    company: u.company,
    phone: u.phone ?? null,
    isAdmin: u.isAdmin,
    isTenantUser: u.isTenantUser,
    approvalStatus: u.approvalStatus,
    approvedAt: u.approvedAt ? u.approvedAt.toISOString() : null,
    rejectedAt: u.rejectedAt ? u.rejectedAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
  };
}

// GET /admin/users — List all users (guests + Microsoft tenant), filterable by status
router.get("/admin/users", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const statusParam = typeof req.query.status === "string" ? req.query.status : "all";
  const allowed = ["pending", "approved", "rejected", "all"] as const;
  type Status = typeof allowed[number];
  const status: Status = (allowed as readonly string[]).includes(statusParam) ? (statusParam as Status) : "all";

  const rows = status === "all"
    ? await db.select().from(usersTable)
    : await db.select().from(usersTable).where(eq(usersTable.approvalStatus, status));

  // Surface pending first, then most recent.
  const statusOrder: Record<string, number> = { pending: 0, approved: 1, rejected: 2 };
  rows.sort((a, b) => {
    const so = (statusOrder[a.approvalStatus] ?? 99) - (statusOrder[b.approvalStatus] ?? 99);
    if (so !== 0) return so;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });

  res.json(ListAdminUsersResponse.parse(rows.map(formatGuestUser)));
});

// POST /admin/users/:id/promote — Grant admin privileges to a user
// POST /admin/users/:id/demote — Revoke admin privileges from a user
async function setUserAdminFlag(
  req: AuthRequest,
  res: Parameters<Parameters<typeof router.post>[1]>[1],
  makeAdmin: boolean,
): Promise<void> {
  const id = Number((req.params as { id?: string }).id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const actor = (req as AuthRequest).user;
  if (!makeAdmin) {
    // Don't let an admin demote themselves — they could lock themselves out.
    if (actor && actor.email.toLowerCase() === user.email.toLowerCase()) {
      res.status(400).json({ error: "You cannot remove your own admin privileges." });
      return;
    }
    // Refuse to demote the last admin.
    const [{ value: adminCount }] = await db
      .select({ value: count() })
      .from(usersTable)
      .where(eq(usersTable.isAdmin, true));
    if (user.isAdmin && adminCount <= 1) {
      res.status(400).json({ error: "Cannot remove the last administrator." });
      return;
    }
  } else {
    // Promoting a non-tenant guest only makes sense if they're approved.
    if (!user.isTenantUser && user.approvalStatus !== "approved") {
      res.status(400).json({ error: "Approve this guest account before granting admin privileges." });
      return;
    }
  }

  if (user.isAdmin === makeAdmin) {
    res.json(formatGuestUser(user));
    return;
  }

  const [updated] = await db.update(usersTable)
    .set({ isAdmin: makeAdmin })
    .where(eq(usersTable.id, id))
    .returning();
  req.log.info({ userId: id, makeAdmin, by: actor?.email }, "User admin flag updated");
  res.json(formatGuestUser(updated));
}

router.post("/admin/users/:id/promote", requireAuth, requireAdmin, async (req, res) => {
  await setUserAdminFlag(req as AuthRequest, res, true);
});

router.post("/admin/users/:id/demote", requireAuth, requireAdmin, async (req, res) => {
  await setUserAdminFlag(req as AuthRequest, res, false);
});

async function getAppName(): Promise<string> {
  try {
    const [branding] = await db.select().from(brandingTable).limit(1);
    return branding?.appName || "Room Booking";
  } catch {
    return "Room Booking";
  }
}

async function getAdminContactLine(): Promise<string> {
  try {
    const contacts = await db.select().from(adminContactsTable).where(isNull(adminContactsTable.roomId));
    if (contacts.length === 0) return "Please contact your administrator for more information.";
    const list = contacts.map((c) => `${c.name} <${c.email}>`).join(", ");
    return `For questions, please contact: ${list}`;
  } catch {
    return "Please contact your administrator for more information.";
  }
}

function getLoginUrl(): string {
  const explicit = process.env.APP_PUBLIC_URL;
  if (explicit) return `${explicit.replace(/\/$/, "")}/login`;
  const devDomain = process.env.REPLIT_DEV_DOMAIN;
  if (devDomain) return `https://${devDomain}/login`;
  return "/login";
}

async function notifyGuestApproved(user: typeof usersTable.$inferSelect): Promise<void> {
  try {
    const appName = await getAppName();
    const loginUrl = getLoginUrl();
    const subject = `Your ${appName} account has been approved`;
    const content =
      `Hi ${user.name},\n\n` +
      `Good news — your ${appName} account has been approved. You can now sign in and start booking rooms.\n\n` +
      `Sign in here: ${loginUrl}\n\n` +
      `Welcome aboard!`;
    await sendNotificationEmail(user.name, user.email, subject, content);
  } catch (err) {
    logger.error({ err, userId: user.id }, "Failed to send guest-approved notification email");
  }
}

async function notifyGuestRejected(user: typeof usersTable.$inferSelect): Promise<void> {
  try {
    const appName = await getAppName();
    const contactLine = await getAdminContactLine();
    const subject = `Your ${appName} account request was not approved`;
    const content =
      `Hi ${user.name},\n\n` +
      `Thanks for your interest in ${appName}. After review, your account request was not approved at this time.\n\n` +
      `${contactLine}`;
    await sendNotificationEmail(user.name, user.email, subject, content);
  } catch (err) {
    logger.error({ err, userId: user.id }, "Failed to send guest-rejected notification email");
  }
}

async function setUserApproval(
  req: AuthRequest,
  res: Parameters<Parameters<typeof router.post>[1]>[1],
  action: "approve" | "reject" | "revoke",
): Promise<void> {
  const id = Number((req.params as { id?: string }).id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, id)).limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (user.isAdmin) {
    res.status(400).json({ error: "Cannot change approval status of an admin account. Remove admin privileges first." });
    return;
  }
  if (user.isTenantUser) {
    res.status(400).json({ error: "Microsoft 365 tenant users do not use the approval workflow." });
    return;
  }

  const actorId = Number((req as AuthRequest).user?.id);
  const actorRef = Number.isFinite(actorId) ? actorId : null;
  const now = new Date();

  const patch: Partial<typeof usersTable.$inferInsert> = {};
  if (action === "approve") {
    patch.approvalStatus = "approved";
    patch.approvedBy = actorRef;
    patch.approvedAt = now;
    patch.rejectedBy = null;
    patch.rejectedAt = null;
  } else if (action === "reject") {
    patch.approvalStatus = "rejected";
    patch.rejectedBy = actorRef;
    patch.rejectedAt = now;
    patch.approvedBy = null;
    patch.approvedAt = null;
  } else {
    // revoke — move an approved user back to pending so they can no longer log in.
    patch.approvalStatus = "pending";
    patch.approvedBy = null;
    patch.approvedAt = null;
    patch.rejectedBy = null;
    patch.rejectedAt = null;
  }

  const [updated] = await db.update(usersTable).set(patch).where(eq(usersTable.id, id)).returning();
  req.log.info({ userId: id, action, by: actorRef }, "Guest account approval updated");

  // Fire-and-forget guest notification. Revoke does not email the guest.
  if (action === "approve" && user.approvalStatus !== "approved") {
    void notifyGuestApproved(updated);
  } else if (action === "reject" && user.approvalStatus !== "rejected") {
    void notifyGuestRejected(updated);
  }

  res.json(formatGuestUser(updated));
}

// POST /admin/users/:id/approve
router.post("/admin/users/:id/approve", requireAuth, requireAdmin, async (req, res) => {
  await setUserApproval(req as AuthRequest, res, "approve");
});

// POST /admin/users/:id/reject
router.post("/admin/users/:id/reject", requireAuth, requireAdmin, async (req, res) => {
  await setUserApproval(req as AuthRequest, res, "reject");
});

// POST /admin/users/:id/revoke
router.post("/admin/users/:id/revoke", requireAuth, requireAdmin, async (req, res) => {
  await setUserApproval(req as AuthRequest, res, "revoke");
});

export default router;
