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
    res.json([]);
    return;
  }

  try {
    const people = await searchDirectoryPeople(q, 10);
    res.json(people);
  } catch (err) {
    req.log.warn({ err, q }, "Directory search failed");
    // 403 typically means the app lacks User.Read.All permission. Returning an
    // empty list lets the UI fall back gracefully to free-text email entry.
    res.json([]);
  }
});

export default router;
