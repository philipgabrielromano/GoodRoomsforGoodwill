import { Router } from "express";
import { eq, isNull } from "drizzle-orm";
import { db, usersTable, adminContactsTable } from "@workspace/db";
import {
  RegisterUserBody,
  LoginUserBody,
  LoginUserResponse,
  ValidateMsTokenBody,
  ValidateMsTokenResponse,
  GetMeResponse,
} from "@workspace/api-zod";
import { requireAuth, signToken, type AuthUser, type AuthRequest } from "../middlewares/auth";
import { sendNotificationEmail } from "../lib/graph";
import { logger } from "../lib/logger";

const router = Router();

async function notifyAdminsOfPendingGuest(user: typeof usersTable.$inferSelect): Promise<void> {
  try {
    const contacts = await db.select().from(adminContactsTable).where(isNull(adminContactsTable.roomId));
    if (contacts.length === 0) return;
    const subject = `[Room Booking] New guest account awaiting approval — ${user.name}`;
    const content =
      `A new guest has registered and is awaiting admin approval.\n\n` +
      `Name: ${user.name}\n` +
      `Email: ${user.email}\n` +
      `Company: ${user.company || "(not provided)"}\n` +
      `Phone: ${user.phone ?? "(not provided)"}\n` +
      `Registered: ${user.createdAt.toISOString()}\n\n` +
      `Visit the admin panel's Users tab to approve or reject this account.`;
    for (const contact of contacts) {
      await sendNotificationEmail(contact.name, contact.email, subject, content);
    }
  } catch (err) {
    logger.error({ err, userId: user.id }, "Failed to send pending-guest admin notification");
  }
}

// POST /auth/register — Register a non-tenant user (pending admin approval)
router.post("/auth/register", async (req, res): Promise<void> => {
  const parsed = RegisterUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { name, email, company, phone } = parsed.data;

  const existing = await db.select().from(usersTable).where(eq(usersTable.email, email.toLowerCase())).limit(1);
  if (existing.length > 0) {
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const [user] = await db.insert(usersTable).values({
    name,
    email: email.toLowerCase(),
    company: company ?? "",
    phone: phone ?? null,
    isAdmin: false,
    approvalStatus: "pending",
  }).returning();

  // Fire-and-forget admin notification.
  void notifyAdminsOfPendingGuest(user);

  req.log.info({ userId: user.id, email: user.email }, "Guest registered (pending approval)");
  res.status(201).json({
    status: "pending" as const,
    message: "Your account has been created and is awaiting admin approval. You'll be able to sign in once an administrator approves it.",
  });
});

// POST /auth/login — Login a non-tenant user by email
router.post("/auth/login", async (req, res): Promise<void> => {
  const parsed = LoginUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { email } = parsed.data;

  const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email.toLowerCase())).limit(1);
  if (!user) {
    res.status(401).json({
      error: "No account found with that email. Please register first.",
      code: "account_not_found",
    });
    return;
  }

  // Admins are implicitly approved even if status is somehow not "approved".
  if (!user.isAdmin && user.approvalStatus !== "approved") {
    if (user.approvalStatus === "pending") {
      res.status(403).json({
        error: "Your account is awaiting admin approval.",
        code: "account_pending",
      });
      return;
    }
    res.status(403).json({
      error: "Your account was not approved. Please contact an administrator.",
      code: "account_rejected",
    });
    return;
  }

  const authUser: AuthUser = {
    id: String(user.id),
    email: user.email,
    name: user.name,
    isAdmin: user.isAdmin,
    isTenantUser: false,
    company: user.company,
  };

  const token = signToken(authUser);

  const response = LoginUserResponse.parse({
    token,
    user: {
      id: String(user.id),
      name: user.name,
      email: user.email,
      isAdmin: user.isAdmin,
      isTenantUser: false,
      company: user.company,
    },
  });

  req.log.info({ userId: user.id, email: user.email }, "User logged in");
  res.json(response);
});

// POST /auth/ms-validate — Validate Microsoft access token
router.post("/auth/ms-validate", async (req, res): Promise<void> => {
  const parsed = ValidateMsTokenBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { accessToken } = parsed.data;

  try {
    // Validate by calling Graph /me with the user's own access token
    const graphRes = await fetch("https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!graphRes.ok) {
      res.status(401).json({ error: "Invalid Microsoft access token" });
      return;
    }

    const msUser = await graphRes.json() as {
      id: string;
      displayName: string;
      mail?: string;
      userPrincipalName?: string;
    };

    const email = (msUser.mail ?? msUser.userPrincipalName ?? "").toLowerCase();
    const name = msUser.displayName ?? email;

    // Look up existing user by email. If not present, create with isAdmin=false
    // (unless this email is in the ADMIN_EMAILS bootstrap list, used only to
    // seed the first administrator account). After first insert, isAdmin is
    // managed exclusively through the admin UI.
    const [existing] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);

    let dbUser: typeof usersTable.$inferSelect;
    if (existing) {
      // Keep latest display name / msId in sync, but never change isAdmin here.
      const [updated] = await db.update(usersTable)
        .set({ name, isTenantUser: true, msId: msUser.id, approvalStatus: "approved" })
        .where(eq(usersTable.id, existing.id))
        .returning();
      dbUser = updated;
    } else {
      const bootstrapAdmins = (process.env.ADMIN_EMAILS ?? "")
        .split(",")
        .map(e => e.trim().toLowerCase())
        .filter(Boolean);
      const isBootstrapAdmin = bootstrapAdmins.includes(email);
      const [created] = await db.insert(usersTable).values({
        name,
        email,
        company: "",
        isAdmin: isBootstrapAdmin,
        isTenantUser: true,
        msId: msUser.id,
        approvalStatus: "approved",
      }).returning();
      dbUser = created;
    }

    const authUser: AuthUser = {
      id: `ms:${msUser.id}`,
      email,
      name,
      isAdmin: dbUser.isAdmin,
      isTenantUser: true,
    };

    const token = signToken(authUser);

    const response = ValidateMsTokenResponse.parse({
      token,
      user: {
        id: `ms:${msUser.id}`,
        name,
        email,
        isAdmin: dbUser.isAdmin,
        isTenantUser: true,
        company: null,
      },
    });

    req.log.info({ msId: msUser.id, email, isAdmin: dbUser.isAdmin }, "MS user authenticated");
    res.json(response);
  } catch (err) {
    logger.error({ err }, "MS token validation failed");
    res.status(500).json({ error: "Failed to validate Microsoft token" });
  }
});

// GET /auth/me — Get current user
router.get("/auth/me", requireAuth, async (req, res): Promise<void> => {
  const user = (req as AuthRequest).user!;

  const currentUser = GetMeResponse.parse({
    id: user.id,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    isTenantUser: user.isTenantUser,
    company: user.company ?? null,
  });

  res.json(currentUser);
});

export default router;
