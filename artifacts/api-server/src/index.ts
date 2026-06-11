import app from "./app";
import { logger } from "./lib/logger";
import { seedAdminContactsFromEnv } from "./lib/seedAdminContacts";
import { startGraphRetryWorker, stopGraphRetryWorker } from "./lib/graphRetryWorker";
import { startRoomSyncScheduler, stopRoomSyncScheduler } from "./lib/roomSyncScheduler";
import { startBookingSyncScheduler, stopBookingSyncScheduler } from "./lib/bookingSyncScheduler";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  seedAdminContactsFromEnv().catch((err) => {
    logger.error({ err }, "Failed to seed admin contacts from ADMIN_EMAILS");
  });

  startGraphRetryWorker();
  startRoomSyncScheduler();
  startBookingSyncScheduler();
});

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.once(sig, () => {
    stopGraphRetryWorker();
    stopRoomSyncScheduler();
    stopBookingSyncScheduler();
  });
}
