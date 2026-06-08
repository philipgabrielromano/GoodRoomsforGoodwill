import { Router } from "express";
import { eq, asc, count } from "drizzle-orm";
import { db, equipmentItemsTable } from "@workspace/db";
import {
  CreateEquipmentItemBody,
  UpdateEquipmentItemBody,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin } from "../middlewares/auth";

const router = Router();

const DEFAULT_ITEMS = [
  { name: "Rally Bar Conference Camera", sortOrder: 10 },
  { name: "Projector", sortOrder: 20 },
  { name: "Laptop", sortOrder: 30 },
  { name: "Podium", sortOrder: 40 },
  { name: "TV with DVD", sortOrder: 50 },
];

let seededOnce = false;
async function ensureSeeded() {
  if (seededOnce) return;
  const [{ value: existing }] = await db.select({ value: count() }).from(equipmentItemsTable);
  if (existing === 0) {
    await db.insert(equipmentItemsTable).values(
      DEFAULT_ITEMS.map(i => ({ ...i, active: true })),
    );
  }
  seededOnce = true;
}

function format(i: typeof equipmentItemsTable.$inferSelect) {
  return { id: i.id, name: i.name, sortOrder: i.sortOrder, active: i.active };
}

// GET /equipment-items — public, active only
router.get("/equipment-items", async (_req, res): Promise<void> => {
  await ensureSeeded();
  const rows = await db
    .select()
    .from(equipmentItemsTable)
    .where(eq(equipmentItemsTable.active, true))
    .orderBy(asc(equipmentItemsTable.sortOrder), asc(equipmentItemsTable.name));
  res.json(rows.map(format));
});

// GET /admin/equipment-items — admin, all
router.get("/admin/equipment-items", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  await ensureSeeded();
  const rows = await db
    .select()
    .from(equipmentItemsTable)
    .orderBy(asc(equipmentItemsTable.sortOrder), asc(equipmentItemsTable.name));
  res.json(rows.map(format));
});

// POST /admin/equipment-items
router.post("/admin/equipment-items", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateEquipmentItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { name, sortOrder, active } = parsed.data;
  const [row] = await db
    .insert(equipmentItemsTable)
    .values({ name, sortOrder: sortOrder ?? 0, active: active ?? true })
    .returning();
  res.json(format(row));
});

// PUT /admin/equipment-items/:id
router.put("/admin/equipment-items/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = UpdateEquipmentItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const patch: Partial<typeof equipmentItemsTable.$inferInsert> = {};
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.sortOrder !== undefined) patch.sortOrder = parsed.data.sortOrder;
  if (parsed.data.active !== undefined) patch.active = parsed.data.active;
  if (Object.keys(patch).length === 0) {
    const [row] = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, id)).limit(1);
    if (!row) { res.status(404).json({ error: "Equipment item not found" }); return; }
    res.json(format(row));
    return;
  }
  const [row] = await db.update(equipmentItemsTable).set(patch).where(eq(equipmentItemsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Equipment item not found" }); return; }
  res.json(format(row));
});

// DELETE /admin/equipment-items/:id
router.delete("/admin/equipment-items/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db.select().from(equipmentItemsTable).where(eq(equipmentItemsTable.id, id)).limit(1);
  if (!existing) { res.status(404).json({ error: "Equipment item not found" }); return; }
  await db.delete(equipmentItemsTable).where(eq(equipmentItemsTable.id, id));
  res.status(204).end();
});

export default router;
