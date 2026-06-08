import { Router } from "express";
import { eq, asc, count } from "drizzle-orm";
import { db, refreshmentItemsTable } from "@workspace/db";
import {
  CreateRefreshmentItemBody,
  UpdateRefreshmentItemBody,
} from "@workspace/api-zod";
import { requireAuth, requireAdmin } from "../middlewares/auth";

const router = Router();

const DEFAULT_ITEMS = [
  { name: "Bottled Water", unitPriceCents: 50, sortOrder: 10 },
  { name: "Soda (all flavors)", unitPriceCents: 50, sortOrder: 20 },
  { name: "Easel Paper", unitPriceCents: 3000, sortOrder: 30 },
];

let seededOnce = false;
async function ensureSeeded() {
  if (seededOnce) return;
  const [{ value: existing }] = await db.select({ value: count() }).from(refreshmentItemsTable);
  if (existing === 0) {
    await db.insert(refreshmentItemsTable).values(
      DEFAULT_ITEMS.map(i => ({ ...i, active: true })),
    );
  }
  seededOnce = true;
}

function format(i: typeof refreshmentItemsTable.$inferSelect) {
  return { id: i.id, name: i.name, unitPriceCents: i.unitPriceCents, sortOrder: i.sortOrder, active: i.active };
}

// GET /refreshment-items — public, active only
router.get("/refreshment-items", async (_req, res): Promise<void> => {
  await ensureSeeded();
  const rows = await db
    .select()
    .from(refreshmentItemsTable)
    .where(eq(refreshmentItemsTable.active, true))
    .orderBy(asc(refreshmentItemsTable.sortOrder), asc(refreshmentItemsTable.name));
  res.json(rows.map(format));
});

// GET /admin/refreshment-items — admin, all
router.get("/admin/refreshment-items", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  await ensureSeeded();
  const rows = await db
    .select()
    .from(refreshmentItemsTable)
    .orderBy(asc(refreshmentItemsTable.sortOrder), asc(refreshmentItemsTable.name));
  res.json(rows.map(format));
});

// POST /admin/refreshment-items
router.post("/admin/refreshment-items", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const parsed = CreateRefreshmentItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { name, unitPriceCents, sortOrder, active } = parsed.data;
  const [row] = await db
    .insert(refreshmentItemsTable)
    .values({ name, unitPriceCents, sortOrder: sortOrder ?? 0, active: active ?? true })
    .returning();
  res.json(format(row));
});

// PUT /admin/refreshment-items/:id
router.put("/admin/refreshment-items/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = UpdateRefreshmentItemBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const patch: Partial<typeof refreshmentItemsTable.$inferInsert> = {};
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.unitPriceCents !== undefined) patch.unitPriceCents = parsed.data.unitPriceCents;
  if (parsed.data.sortOrder !== undefined) patch.sortOrder = parsed.data.sortOrder;
  if (parsed.data.active !== undefined) patch.active = parsed.data.active;
  if (Object.keys(patch).length === 0) {
    const [row] = await db.select().from(refreshmentItemsTable).where(eq(refreshmentItemsTable.id, id)).limit(1);
    if (!row) { res.status(404).json({ error: "Refreshment item not found" }); return; }
    res.json(format(row));
    return;
  }
  const [row] = await db.update(refreshmentItemsTable).set(patch).where(eq(refreshmentItemsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Refreshment item not found" }); return; }
  res.json(format(row));
});

// DELETE /admin/refreshment-items/:id
router.delete("/admin/refreshment-items/:id", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const [existing] = await db.select().from(refreshmentItemsTable).where(eq(refreshmentItemsTable.id, id)).limit(1);
  if (!existing) { res.status(404).json({ error: "Refreshment item not found" }); return; }
  await db.delete(refreshmentItemsTable).where(eq(refreshmentItemsTable.id, id));
  res.status(204).end();
});

export default router;
