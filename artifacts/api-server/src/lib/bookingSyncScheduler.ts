import { isGraphConfigured } from "./graph";
import { logger } from "./logger";
import { syncBookingsFromM365 } from "./bookingSync";

const ONE_HOUR_MS = 60 * 60 * 1000;
const INITIAL_DELAY_MS = 90 * 1000; // wait ~1.5 min after boot

// The hourly job only needs a small past window to catch events that were just
// moved/edited near "now"; the one-time backfill (admin endpoint) covers 30 days.
const HOURLY_PAST_DAYS = 1;

let handle: NodeJS.Timeout | null = null;
let stopRequested = false;
let running = false;
let lastRunAt: Date | null = null;
let lastError: string | null = null;

export function getLastBookingSyncRunAt(): Date | null {
  return lastRunAt;
}

export function getLastBookingSyncError(): string | null {
  return lastError;
}

async function tick(): Promise<void> {
  if (stopRequested || running) return;
  if (!isGraphConfigured()) {
    logger.debug("Skipping scheduled booking sync — Microsoft 365 not configured");
    return;
  }
  running = true;
  try {
    const result = await syncBookingsFromM365({ pastDays: HOURLY_PAST_DAYS });
    lastRunAt = new Date();
    lastError = null;
    logger.info(
      {
        added: result.added,
        updated: result.updated,
        cancelled: result.cancelled,
        roomsProcessed: result.roomsProcessed,
        errorCount: result.errors.length,
      },
      "Scheduled M365 booking sync completed",
    );
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "Scheduled M365 booking sync failed");
  } finally {
    running = false;
  }
}

export function startBookingSyncScheduler(): void {
  if (handle) return;
  stopRequested = false;

  const loop = async (): Promise<void> => {
    await tick();
    if (!stopRequested) {
      handle = setTimeout(loop, ONE_HOUR_MS);
    }
  };

  handle = setTimeout(loop, INITIAL_DELAY_MS);
  logger.info(
    { intervalMs: ONE_HOUR_MS, initialDelayMs: INITIAL_DELAY_MS },
    "M365 booking sync scheduler started",
  );
}

export function stopBookingSyncScheduler(): void {
  stopRequested = true;
  if (handle) {
    clearTimeout(handle);
    handle = null;
  }
}
