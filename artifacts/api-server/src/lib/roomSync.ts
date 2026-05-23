import { eq, inArray } from "drizzle-orm";
import { db, roomsTable } from "@workspace/db";
import { isGraphConfigured, listTenantRooms } from "./graph";
import { logger } from "./logger";

export type SyncRoomEntry = {
  displayName: string;
  mailboxAddress: string;
  capacity: number;
  building: string | null;
  floor: string | null;
};

export type SyncRoomUpdate = {
  id: number;
  mailboxAddress: string;
  displayNameBefore: string;
  displayNameAfter: string;
  capacityBefore: number;
  capacityAfter: number;
  buildingBefore: string | null;
  buildingAfter: string | null;
  floorBefore: string | null;
  floorAfter: string | null;
  reactivated: boolean;
};

export type SyncRoomDeactivated = {
  id: number;
  displayName: string;
  mailboxAddress: string;
};

export type SyncRoomsResult = {
  dryRun: boolean;
  tenantTotal: number;
  added: number;
  updated: number;
  deactivated: number;
  addedRooms: SyncRoomEntry[];
  updatedRooms: SyncRoomUpdate[];
  deactivatedRooms: SyncRoomDeactivated[];
};

export class RoomSyncNotConfiguredError extends Error {
  readonly name = "RoomSyncNotConfiguredError";
}

export class RoomSyncGraphError extends Error {
  readonly name = "RoomSyncGraphError";
  readonly graphStatus: number | null;
  readonly graphDetail: string;
  constructor(message: string, graphStatus: number | null, graphDetail: string) {
    super(message);
    this.graphStatus = graphStatus;
    this.graphDetail = graphDetail;
  }
}

export async function syncRoomsFromM365(opts: { dryRun: boolean }): Promise<SyncRoomsResult> {
  if (!isGraphConfigured()) {
    throw new RoomSyncNotConfiguredError(
      "Microsoft 365 is not configured. Set MS_TENANT_ID, MS_CLIENT_ID, and MS_CLIENT_SECRET.",
    );
  }

  let places;
  try {
    places = await listTenantRooms();
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const statusMatch = raw.match(/failed:\s*(\d{3})/);
    const status = statusMatch ? Number(statusMatch[1]) : null;
    let hint = "";
    if (status === 403) {
      hint =
        " Your app registration is missing the Place.Read.All application permission, or admin consent has not been granted for it.";
    } else if (status === 401) {
      hint = " Microsoft 365 rejected the credentials. Check MS_TENANT_ID, MS_CLIENT_ID, and MS_CLIENT_SECRET.";
    }
    throw new RoomSyncGraphError(
      `Failed to list rooms from Microsoft 365${status ? ` (Graph returned ${status})` : ""}.${hint}`,
      status,
      raw.slice(0, 500),
    );
  }

  const tenantByAddr = new Map<string, {
    displayName: string;
    mailboxAddress: string;
    capacity: number | null;
    building: string | null;
    floor: string | null;
  }>();
  for (const p of places) {
    if (!p.emailAddress) continue;
    const building = typeof p.building === "string" && p.building.trim() ? p.building.trim() : null;
    let floor: string | null = null;
    if (typeof p.floorLabel === "string" && p.floorLabel.trim()) {
      floor = p.floorLabel.trim();
    } else if (typeof p.floorNumber === "number" && Number.isFinite(p.floorNumber)) {
      floor = String(p.floorNumber);
    }
    tenantByAddr.set(p.emailAddress.toLowerCase(), {
      displayName: p.displayName || p.emailAddress,
      mailboxAddress: p.emailAddress,
      capacity: typeof p.capacity === "number" && p.capacity > 0 ? p.capacity : null,
      building,
      floor,
    });
  }

  const existing = await db.select().from(roomsTable);
  const existingByAddr = new Map<string, typeof existing[number]>();
  for (const r of existing) existingByAddr.set(r.mailboxAddress.toLowerCase(), r);

  const toAdd: { displayName: string; mailboxAddress: string; capacity: number; building: string | null; floor: string | null }[] = [];
  const toUpdate: {
    id: number;
    mailboxAddress: string;
    displayName?: string;
    capacity?: number;
    building?: string | null;
    floor?: string | null;
    reactivated: boolean;
    before: { displayName: string; capacity: number; building: string | null; floor: string | null; active: boolean };
  }[] = [];
  const toDeactivate: typeof existing = [];

  for (const [key, t] of tenantByAddr) {
    const local = existingByAddr.get(key);
    if (!local) {
      toAdd.push({
        displayName: t.displayName,
        mailboxAddress: t.mailboxAddress,
        capacity: t.capacity ?? 10,
        building: t.building,
        floor: t.floor,
      });
      continue;
    }
    const newName = t.displayName;
    const newCapacity = t.capacity ?? local.capacity;
    // Only overwrite building/floor when M365 provides a value; preserve manual edits otherwise.
    const newBuilding = t.building ?? local.building;
    const newFloor = t.floor ?? local.floor;
    const nameChanged = newName !== local.displayName;
    const capacityChanged = newCapacity !== local.capacity;
    const buildingChanged = newBuilding !== local.building;
    const floorChanged = newFloor !== local.floor;
    const reactivated = !local.active;
    if (nameChanged || capacityChanged || buildingChanged || floorChanged || reactivated) {
      toUpdate.push({
        id: local.id,
        mailboxAddress: local.mailboxAddress,
        displayName: nameChanged ? newName : undefined,
        capacity: capacityChanged ? newCapacity : undefined,
        building: buildingChanged ? newBuilding : undefined,
        floor: floorChanged ? newFloor : undefined,
        reactivated,
        before: {
          displayName: local.displayName,
          capacity: local.capacity,
          building: local.building,
          floor: local.floor,
          active: local.active,
        },
      });
    }
  }

  for (const r of existing) {
    if (!tenantByAddr.has(r.mailboxAddress.toLowerCase()) && r.active) {
      toDeactivate.push(r);
    }
  }

  const planAdded: SyncRoomEntry[] = toAdd.map(r => ({
    displayName: r.displayName,
    mailboxAddress: r.mailboxAddress,
    capacity: r.capacity,
    building: r.building,
    floor: r.floor,
  }));
  const planUpdated: SyncRoomUpdate[] = toUpdate.map(u => ({
    id: u.id,
    mailboxAddress: u.mailboxAddress,
    displayNameBefore: u.before.displayName,
    displayNameAfter: u.displayName ?? u.before.displayName,
    capacityBefore: u.before.capacity,
    capacityAfter: u.capacity ?? u.before.capacity,
    buildingBefore: u.before.building,
    buildingAfter: u.building !== undefined ? u.building : u.before.building,
    floorBefore: u.before.floor,
    floorAfter: u.floor !== undefined ? u.floor : u.before.floor,
    reactivated: u.reactivated,
  }));
  const planDeactivated: SyncRoomDeactivated[] = toDeactivate.map(r => ({
    id: r.id,
    displayName: r.displayName,
    mailboxAddress: r.mailboxAddress,
  }));

  if (opts.dryRun) {
    return {
      dryRun: true,
      tenantTotal: tenantByAddr.size,
      added: planAdded.length,
      updated: planUpdated.length,
      deactivated: planDeactivated.length,
      addedRooms: planAdded,
      updatedRooms: planUpdated,
      deactivatedRooms: planDeactivated,
    };
  }

  let addedRows: typeof roomsTable.$inferSelect[] = [];
  const updatedRows: typeof roomsTable.$inferSelect[] = [];
  let deactivatedRows: typeof roomsTable.$inferSelect[] = [];

  if (toAdd.length > 0) {
    const values = toAdd.map(r => ({
      displayName: r.displayName,
      mailboxAddress: r.mailboxAddress,
      capacity: r.capacity,
      bufferMinutes: 15,
      active: true,
      building: r.building,
      floor: r.floor,
      setupOptions: ["boardroom", "classroom", "u-shape", "theatre"],
    }));
    addedRows = await db
      .insert(roomsTable)
      .values(values)
      .onConflictDoNothing({ target: roomsTable.mailboxAddress })
      .returning();
  }

  for (const u of toUpdate) {
    const patch: Partial<typeof roomsTable.$inferInsert> = {};
    if (u.displayName !== undefined) patch.displayName = u.displayName;
    if (u.capacity !== undefined) patch.capacity = u.capacity;
    if (u.building !== undefined) patch.building = u.building;
    if (u.floor !== undefined) patch.floor = u.floor;
    if (u.reactivated) patch.active = true;
    if (Object.keys(patch).length === 0) continue;
    const [row] = await db.update(roomsTable).set(patch).where(eq(roomsTable.id, u.id)).returning();
    if (row) updatedRows.push(row);
  }

  if (toDeactivate.length > 0) {
    const ids = toDeactivate.map(r => r.id);
    deactivatedRows = await db
      .update(roomsTable)
      .set({ active: false })
      .where(inArray(roomsTable.id, ids))
      .returning();
  }

  logger.info(
    {
      added: addedRows.length,
      updated: updatedRows.length,
      deactivated: deactivatedRows.length,
      tenantTotal: tenantByAddr.size,
    },
    "Synced rooms from M365",
  );

  return {
    dryRun: false,
    tenantTotal: tenantByAddr.size,
    added: addedRows.length,
    updated: updatedRows.length,
    deactivated: deactivatedRows.length,
    addedRooms: addedRows.map(r => ({
      displayName: r.displayName,
      mailboxAddress: r.mailboxAddress,
      capacity: r.capacity,
      building: r.building,
      floor: r.floor,
    })),
    updatedRooms: planUpdated.filter(u => updatedRows.some(r => r.id === u.id)),
    deactivatedRooms: deactivatedRows.map(r => ({
      id: r.id,
      displayName: r.displayName,
      mailboxAddress: r.mailboxAddress,
    })),
  };
}
