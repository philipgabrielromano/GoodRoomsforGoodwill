import { Router } from "express";
import { requireAuth } from "../middlewares/auth";
import type { AuthRequest } from "../middlewares/auth";
import { searchDirectoryPeople, isGraphConfigured } from "../lib/graph";

const router = Router();

router.get("/directory/search", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user;
  if (!user?.isTenantUser && !user?.isAdmin) {
    res.status(403).json({ error: "Directory search is restricted to organization members." });
    return;
  }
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
    const message = err instanceof Error ? err.message : String(err);
    req.log.error({ err, q }, "Directory search failed");
    // 403 → app registration is missing User.Read.All (or admin consent).
    // Return 403 with a clear, actionable message so the UI can show it.
    if (/\b403\b/.test(message) || /Authorization_RequestDenied/i.test(message) || /Insufficient privileges/i.test(message)) {
      res.status(403).json({
        error: "Microsoft 365 directory search is not authorized. An admin must grant the Microsoft Graph 'User.Read.All' application permission to the GoodRooms app registration in Azure (Entra ID → App registrations → API permissions → add User.Read.All → Grant admin consent). You can still add attendees by typing their email address.",
        code: "GRAPH_FORBIDDEN",
      });
      return;
    }
    res.status(502).json({
      error: "Could not reach Microsoft 365 directory. You can still add attendees by typing their email address.",
      code: "GRAPH_UNAVAILABLE",
    });
  }
});

export default router;
