import { isGraphConfigured } from "./graph";
import { logger } from "./logger";
import { syncRoomsFromM365 } from "./roomSync";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const INITIAL_DELAY_MS = 60 * 1000; // wait a minute after boot

let handle: NodeJS.Timeout | null = null;
let stopRequested = false;
let running = false;
let lastRunAt: Date | null = null;
let lastError: string | null = null;

export function getLastRoomSyncRunAt(): Date | null {
  return lastRunAt;
}

export function getLastRoomSyncError(): string | null {
  return lastError;
}

async function tick(): Promise<void> {
  if (stopRequested || running) return;
  if (!isGraphConfigured()) {
    logger.debug("Skipping scheduled room sync — Microsoft 365 not configured");
    return;
  }
  running = true;
  try {
    const result = await syncRoomsFromM365({ dryRun: false });
    lastRunAt = new Date();
    lastError = null;
    logger.info(
      {
        tenantTotal: result.tenantTotal,
        added: result.added,
        updated: result.updated,
        deactivated: result.deactivated,
      },
      "Scheduled M365 room sync completed",
    );
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    logger.error({ err }, "Scheduled M365 room sync failed");
  } finally {
    running = false;
  }
}

export function startRoomSyncScheduler(): void {
  if (handle) return;
  stopRequested = false;

  const loop = async (): Promise<void> => {
    await tick();
    if (!stopRequested) {
      handle = setTimeout(loop, TWENTY_FOUR_HOURS_MS);
    }
  };

  handle = setTimeout(loop, INITIAL_DELAY_MS);
  logger.info(
    { intervalMs: TWENTY_FOUR_HOURS_MS, initialDelayMs: INITIAL_DELAY_MS },
    "M365 room sync scheduler started",
  );
}

export function stopRoomSyncScheduler(): void {
  stopRequested = true;
  if (handle) {
    clearTimeout(handle);
    handle = null;
  }
}
