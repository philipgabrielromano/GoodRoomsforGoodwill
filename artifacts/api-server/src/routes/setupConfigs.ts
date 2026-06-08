import { Router } from "express";
import { eq, sql, asc, and, count } from "drizzle-orm";
import { db, setupConfigsTable, bookingsTable, roomsTable } from "@workspace/db";
import {
  CreateSetupConfigBody,
  UpdateSetupConfigBody,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin } from "../middlewares/auth";

const router = Router();

const DEFAULT_CONFIGS = [
  { value: "boardroom", label: "Boardroom", capacity: 12, sortOrder: 10 },
  { value: "classroom", label: "Classroom", capacity: 26, sortOrder: 20 },
  { value: "u-shape", label: "U-Shape", capacity: 22, sortOrder: 30 },
  { value: "theatre", label: "Theatre", capacity: 70, sortOrder: 40 },
  { value: "standing", label: "Standing", capacity: 40, sortOrder: 50 },
  { value: "open", label: "Open / Flexible", capacity: 30, sortOrder: 60 },
];

let seededOnce = false;
async function ensureSeeded() {
  if (seededOnce) return;
  const [{ value: existing }] = await db.select({ value: count() }).from(setupConfigsTable);
  if (existing === 0) {
    await db.insert(setupConfigsTable).values(
      DEFAULT_CONFIGS.map(c => ({ ...c, active: true })),
    ).onConflictDoNothing({ target: setupConfigsTable.value });
  }
  seededOnce = true;
}

function format(c: typeof setupConfigsTable.$inferSelect) {
  return { id: c.id, value: c.value, label: c.label, capacity: c.capacity, sortOrder: c.sortOrder, active: c.active };
}

// GET /setup-configs — public, active only
router.get("/setup-configs", async (_req, res): Promise<void> => {
  await ensureSeeded();
  const rows = await db
    .select()
    .from(setupConfigsTable)
    .where(eq(setupConfigsTable.active, true))
    .orderBy(asc(setupConfigsTable.sortOrder), asc(setupConfigsTable.label));
  res.json(rows.map(format));
});

// GET /admin/setup-configs — admin, all
router.get("/admin/setup-configs", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  await ensureSeeded();
  const rows = await db
    .select()
    .from(setupConfigsTable)
    .orderBy(asc(setupConfigsTable.sortOrder), asc(setupConfigsTable.label));
  res.json(rows.map(format));
});

// POST /admin/setup-configs
router.post("/admin/setup-configs", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateSetupConfigBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { value, label, capacity, sortOrder, active } = parsed.data;
  try {
    const [row] = await db
      .insert(setupConfigsTable)
      .values({
        value: value.toLowerCase(),
        label,
        capacity: capacity ?? 10,
        sortOrder: sortOrder ?? 0,
        active: active ?? true,
      })
      .returning();
    res.json(format(row));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/duplicate key|unique/i.test(msg)) {
      res.status(409).json({ error: `A setup configuration with value "${value}" already exists.` });
      return;
    }
    req.log.error({ err }, "Failed to create setup config");
    res.status(500).json({ error: "Failed to create setup configuration" });
  }
});

// PUT /admin/setup-configs/:id
router.put("/admin/setup-configs/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = UpdateSetupConfigBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const patch: Partial<typeof setupConfigsTable.$inferInsert> = {};
  if (parsed.data.label !== undefined) patch.label = parsed.data.label;
  if (parsed.data.capacity !== undefined) patch.capacity = parsed.data.capacity;
  if (parsed.data.sortOrder !== undefined) patch.sortOrder = parsed.data.sortOrder;
  if (parsed.data.active !== undefined) patch.active = parsed.data.active;
  if (Object.keys(patch).length === 0) {
    const [row] = await db.select().from(setupConfigsTable).where(eq(setupConfigsTable.id, id)).limit(1);
    if (!row) { res.status(404).json({ error: "Setup configuration not found" }); return; }
    res.json(format(row));
    return;
  }
  const [row] = await db.update(setupConfigsTable).set(patch).where(eq(setupConfigsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Setup configuration not found" }); return; }
  res.json(format(row));
});

// DELETE /admin/setup-configs/:id
router.delete("/admin/setup-configs/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db.select().from(setupConfigsTable).where(eq(setupConfigsTable.id, id)).limit(1);
  if (!existing) { res.status(404).json({ error: "Setup configuration not found" }); return; }

  // Check usage on bookings and rooms before deleting.
  const [{ value: bookingCount }] = await db
    .select({ value: count() })
    .from(bookingsTable)
    .where(eq(bookingsTable.setupConfig, existing.value));
  const [{ value: roomCount }] = await db
    .select({ value: count() })
    .from(roomsTable)
    .where(sql`${existing.value} = ANY(${roomsTable.setupOptions})`);

  if (bookingCount > 0 || roomCount > 0) {
    res.status(409).json({
      error: `"${existing.label}" is in use and cannot be deleted. Deactivate it instead to hide it from new bookings while preserving history.`,
      bookingCount,
      roomCount,
    });
    return;
  }

  await db.delete(setupConfigsTable).where(eq(setupConfigsTable.id, id));
  res.status(204).end();
});

export default router;
