import { and, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  graphFailureLogsTable,
  roomsTable,
  bookingsTable,
  adminContactsTable,
  type GraphRetryPayload,
} from "@workspace/db";
import { logger } from "./logger";
import {
  createRoomEvent,
  deleteRoomEvent,
  updateRoomEvent,
  sendNotificationEmail,
  isGraphConfigured,
} from "./graph";

// Exponential backoff schedule (ms). Index = attemptCount AFTER the failure.
// First retry waits ~30s; final retry waits ~4h. After MAX_ATTEMPTS, escalate.
const BACKOFFS_MS = [
  30 * 1000,
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
  4 * 60 * 60 * 1000,
];
export const MAX_RETRY_ATTEMPTS = BACKOFFS_MS.length;

const POLL_INTERVAL_MS = 30 * 1000;

// How long a worker may hold a row before another tick is allowed to reclaim
// it. Must be larger than the worst-case Graph operation latency so the same
// row isn't picked up twice while still in flight, but small enough that a
// crashed worker's rows are healed quickly.
const LEASE_MS = 5 * 60 * 1000;

let pollHandle: ReturnType<typeof setTimeout> | null = null;
let running = false;
let stopRequested = false;

/**
 * Compute when the next retry should fire, given the failure has just happened
 * for the Nth time (zero-indexed). Returns null when retries are exhausted.
 */
export function nextAttemptDelayMs(attemptIndex: number): number | null {
  if (attemptIndex < 0 || attemptIndex >= BACKOFFS_MS.length) return null;
  return BACKOFFS_MS[attemptIndex];
}

/**
 * Schedule the initial retry for a freshly-logged failure. Caller has just
 * inserted the row; this stamps next_attempt_at with the first backoff.
 */
export async function scheduleInitialRetry(failureId: number): Promise<void> {
  const firstDelay = BACKOFFS_MS[0];
  await db
    .update(graphFailureLogsTable)
    .set({ nextAttemptAt: new Date(Date.now() + firstDelay) })
    .where(eq(graphFailureLogsTable.id, failureId));
}

async function notifyAdminsOfPersistentFailure(
  failureId: number,
  operation: string,
  roomId: number | null,
  payload: GraphRetryPayload | null,
  lastError: string,
): Promise<void> {
  let roomName = "(unknown room)";
  let mailboxAddress = payload?.mailboxAddress ?? "(unknown)";
  if (roomId != null) {
    const [room] = await db.select().from(roomsTable).where(eq(roomsTable.id, roomId)).limit(1);
    if (room) {
      roomName = room.displayName;
      mailboxAddress = room.mailboxAddress;
    }
  }

  const [globalContacts, roomContacts] = await Promise.all([
    db.select().from(adminContactsTable).where(isNull(adminContactsTable.roomId)),
    roomId != null
      ? db.select().from(adminContactsTable).where(eq(adminContactsTable.roomId, roomId))
      : Promise.resolve([] as Array<typeof adminContactsTable.$inferSelect>),
  ]);
  const seen = new Set<string>();
  const recipients = [...globalContacts, ...roomContacts].filter((c) => {
    const k = c.email.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const opLabel = operation === "create" ? "created" : operation === "delete" ? "deleted" : "updated";
  const subject = `[Room Booking] Microsoft 365 Calendar Error — ${roomName}`;
  const content =
    `A Microsoft 365 calendar event could not be ${opLabel} for room "${roomName}" (${mailboxAddress}) ` +
    `after ${MAX_RETRY_ATTEMPTS} automatic retries.\n\n` +
    `Last error: ${lastError}\n\n` +
    `Failure log entry: #${failureId}\n\n` +
    `Please verify the room mailbox has Calendars.ReadWrite permission and that the Graph token is valid.`;

  for (const c of recipients) {
    await sendNotificationEmail(c.name, c.email, subject, content);
  }
}

async function executeRetry(payload: GraphRetryPayload): Promise<{ ok: true; eventId?: string } | { ok: false; error: string }> {
  try {
    if (payload.type === "update") {
      const ok = await updateRoomEvent(payload.mailboxAddress, payload.eventId, payload.updates);
      if (!ok) return { ok: false, error: "updateRoomEvent returned false" };
      return { ok: true };
    }
    if (payload.type === "delete") {
      await deleteRoomEvent(payload.mailboxAddress, payload.eventId);
      return { ok: true };
    }
    if (payload.type === "create") {
      const eventId = await createRoomEvent(
        payload.mailboxAddress,
        payload.subject,
        payload.startDateTime,
        payload.endDateTime,
        payload.organizerName,
        payload.organizerEmail,
        payload.body,
        payload.extraAttendees ?? [],
      );
      if (!eventId) return { ok: false, error: "createRoomEvent returned null" };
      return { ok: true, eventId };
    }
    return { ok: false, error: `Unknown payload type` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function processOne(row: typeof graphFailureLogsTable.$inferSelect): Promise<void> {
  const payload = row.payload;
  if (!payload) return;

  // Lease-based claim: stamp lastAttemptAt as our lease without touching
  // nextAttemptAt. This is crash-safe — if the process dies between claim and
  // result, the row's schedule is unchanged and a later tick will reclaim it
  // once the lease expires. The WHERE clause prevents two ticks from claiming
  // the same row concurrently.
  const claimTime = new Date();
  const leaseCutoff = new Date(claimTime.getTime() - LEASE_MS);
  const claimed = await db
    .update(graphFailureLogsTable)
    .set({ lastAttemptAt: claimTime })
    .where(
      and(
        eq(graphFailureLogsTable.id, row.id),
        isNull(graphFailureLogsTable.resolvedAt),
        isNotNull(graphFailureLogsTable.nextAttemptAt),
        lte(graphFailureLogsTable.nextAttemptAt, claimTime),
        or(
          isNull(graphFailureLogsTable.lastAttemptAt),
          lte(graphFailureLogsTable.lastAttemptAt, leaseCutoff),
        ),
      ),
    )
    .returning({ id: graphFailureLogsTable.id });
  if (claimed.length === 0) return; // another worker holds a fresh lease

  const result = await executeRetry(payload);
  const newAttemptCount = row.attemptCount + 1;

  if (result.ok) {
    // For successful create retries, write the new event ID back to the
    // booking. If the booking row no longer exists (e.g. the user cancelled
    // while the retry was queued), the freshly-created Graph event would be
    // orphaned — delete it as a compensating action so the room's calendar
    // doesn't end up with a phantom hold.
    let compensated = false;
    let compensationError: string | null = null;
    if (payload.type === "create" && result.eventId) {
      if (row.bookingId == null) {
        // No booking to attach to: undo the create.
        try {
          await deleteRoomEvent(payload.mailboxAddress, result.eventId);
        } catch (err) {
          compensationError = err instanceof Error ? err.message : String(err);
        }
        compensated = true;
      } else {
        const updated = await db
          .update(bookingsTable)
          .set({ m365EventId: result.eventId })
          .where(eq(bookingsTable.id, row.bookingId))
          .returning({ id: bookingsTable.id });
        if (updated.length === 0) {
          // Booking was deleted while we were creating. Undo the create.
          try {
            await deleteRoomEvent(payload.mailboxAddress, result.eventId);
          } catch (err) {
            compensationError = err instanceof Error ? err.message : String(err);
          }
          compensated = true;
        }
      }
    }

    if (compensated && compensationError) {
      // The booking is gone but we couldn't remove the orphan event we just
      // created. Re-queue this row as a delete retry so the worker keeps
      // trying — don't mark resolved, or the orphan will be lost.
      const delay = nextAttemptDelayMs(newAttemptCount);
      const errorSuffix = `\n[retry #${newAttemptCount} @ ${new Date().toISOString()}] create succeeded but booking was removed; compensating delete failed: ${compensationError}`;
      const newMessage = (row.errorMessage + errorSuffix).slice(-4000);
      const compensatingPayload: GraphRetryPayload = {
        type: "delete",
        mailboxAddress: payload.mailboxAddress,
        eventId: result.eventId!,
      };
      if (delay == null) {
        await db
          .update(graphFailureLogsTable)
          .set({
            attemptCount: newAttemptCount,
            operation: "delete",
            payload: compensatingPayload,
            errorMessage: newMessage,
            nextAttemptAt: null,
            notifiedAdminAt: row.notifiedAdminAt ?? new Date(),
          })
          .where(eq(graphFailureLogsTable.id, row.id));
        if (!row.notifiedAdminAt) {
          try {
            await notifyAdminsOfPersistentFailure(row.id, "delete", row.roomId, compensatingPayload, compensationError);
          } catch (err) {
            logger.error({ err, failureId: row.id }, "Failed to send compensation-orphan admin notification");
          }
        }
      } else {
        await db
          .update(graphFailureLogsTable)
          .set({
            attemptCount: newAttemptCount,
            operation: "delete",
            payload: compensatingPayload,
            errorMessage: newMessage,
            nextAttemptAt: new Date(Date.now() + delay),
          })
          .where(eq(graphFailureLogsTable.id, row.id));
      }
      logger.warn(
        { failureId: row.id, eventId: result.eventId, error: compensationError },
        "Compensating delete failed after orphan-create — re-queued as delete retry",
      );
      return;
    }

    await db
      .update(graphFailureLogsTable)
      .set({
        attemptCount: newAttemptCount,
        resolvedAt: new Date(),
        nextAttemptAt: null,
      })
      .where(eq(graphFailureLogsTable.id, row.id));

    logger.info(
      { failureId: row.id, operation: row.operation, attempt: newAttemptCount, compensated },
      compensated ? "Graph create retry succeeded but booking was gone — compensating delete done" : "Graph operation retry succeeded",
    );
    return;
  }

  // Failure: append last error, decide whether to schedule another retry or escalate.
  const errorSuffix = `\n[retry #${newAttemptCount} @ ${new Date().toISOString()}] ${result.error}`;
  const newMessage = (row.errorMessage + errorSuffix).slice(-4000);
  const delay = nextAttemptDelayMs(newAttemptCount);

  if (delay == null) {
    // Exhausted: stop retrying, escalate to admins (unless already notified).
    await db
      .update(graphFailureLogsTable)
      .set({
        attemptCount: newAttemptCount,
        nextAttemptAt: null,
        errorMessage: newMessage,
        notifiedAdminAt: row.notifiedAdminAt ?? new Date(),
      })
      .where(eq(graphFailureLogsTable.id, row.id));

    if (!row.notifiedAdminAt) {
      try {
        await notifyAdminsOfPersistentFailure(
          row.id,
          row.operation,
          row.roomId,
          payload,
          result.error,
        );
      } catch (err) {
        logger.error({ err, failureId: row.id }, "Failed to send persistent-failure admin notification");
      }
    }

    logger.warn(
      { failureId: row.id, operation: row.operation, attempts: newAttemptCount, lastError: result.error },
      "Graph operation retries exhausted — escalated to admins",
    );
    return;
  }

  await db
    .update(graphFailureLogsTable)
    .set({
      attemptCount: newAttemptCount,
      nextAttemptAt: new Date(Date.now() + delay),
      errorMessage: newMessage,
    })
    .where(eq(graphFailureLogsTable.id, row.id));

  logger.info(
    { failureId: row.id, attempt: newAttemptCount, nextDelayMs: delay, error: result.error },
    "Graph operation retry failed — scheduled next attempt",
  );
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    if (!isGraphConfigured()) return;

    const now = new Date();
    const leaseCutoff = new Date(now.getTime() - LEASE_MS);
    // Pick rows that are due (nextAttemptAt <= now) and not currently held by
    // another worker's fresh lease. A row whose lease has expired (worker
    // crashed mid-attempt) becomes eligible again and is reclaimed atomically
    // inside processOne.
    const due = await db
      .select()
      .from(graphFailureLogsTable)
      .where(
        and(
          isNull(graphFailureLogsTable.resolvedAt),
          isNotNull(graphFailureLogsTable.payload),
          isNotNull(graphFailureLogsTable.nextAttemptAt),
          lte(graphFailureLogsTable.nextAttemptAt, now),
          sql`${graphFailureLogsTable.attemptCount} < ${MAX_RETRY_ATTEMPTS}`,
          or(
            isNull(graphFailureLogsTable.lastAttemptAt),
            lte(graphFailureLogsTable.lastAttemptAt, leaseCutoff),
          ),
        ),
      )
      .limit(25);

    for (const row of due) {
      if (stopRequested) break;
      await processOne(row);
    }
  } catch (err) {
    logger.error({ err }, "Graph retry worker tick failed");
  } finally {
    running = false;
  }
}

export function startGraphRetryWorker(): void {
  if (pollHandle) return;
  stopRequested = false;
  const loop = async (): Promise<void> => {
    await tick();
    if (!stopRequested) {
      pollHandle = setTimeout(loop, POLL_INTERVAL_MS);
    }
  };
  // Kick off shortly after boot so we don't fight server startup.
  pollHandle = setTimeout(loop, 5000);
  logger.info({ pollIntervalMs: POLL_INTERVAL_MS, maxAttempts: MAX_RETRY_ATTEMPTS }, "Graph retry worker started");
}

export function stopGraphRetryWorker(): void {
  stopRequested = true;
  if (pollHandle) {
    clearTimeout(pollHandle);
    pollHandle = null;
  }
}
