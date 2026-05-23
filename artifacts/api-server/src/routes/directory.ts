import { Router } from "express";
import { requireAuth } from "../middlewares/auth";
import { searchDirectoryPeople, isGraphConfigured } from "../lib/graph";

const router = Router();

router.get("/directory/search", requireAuth, async (req, res): Promise<void> => {
  const q = typeof req.query["q"] === "string" ? req.query["q"].trim() : "";
  if (q.length < 2) {
    res.json([]);
    return;
  }

  if (!isGraphConfigured()) {
    req.log.warn({ q }, "Directory search skipped — Graph not configured");
    res.json([]);
    return;
  }

  try {
    const people = await searchDirectoryPeople(q, 10);
    req.log.info({ q, count: people.length }, "Directory search completed");
    res.json(people);
  } catch (err) {
    // 403 typically means the app lacks User.Read.All permission. Log loudly
    // so admins can diagnose; return an empty list so the UI gracefully falls
    // back to free-text email entry.
    req.log.error({ err, q }, "Directory search failed");
    res.json([]);
  }
});

export default router;
