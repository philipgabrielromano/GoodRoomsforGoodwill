import { Router } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  RegisterUserBody,
  LoginUserBody,
  LoginUserResponse,
  ValidateMsTokenBody,
  ValidateMsTokenResponse,
  GetMeResponse,
} from "@workspace/api-zod";
import { requireAuth, signToken, type AuthUser, type AuthRequest } from "../middlewares/auth";
import { logger } from "../lib/logger";

const router = Router();

// POST /auth/register — Register a non-tenant user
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
  }).returning();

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

  req.log.info({ userId: user.id, email: user.email }, "User registered");
  res.status(201).json(response);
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
    res.status(401).json({ error: "No account found with that email. Please register first." });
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

    // Check if this MS user is marked as admin via env var
    const adminEmails = (process.env.ADMIN_EMAILS ?? "").split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
    const isAdmin = adminEmails.includes(email);

    const authUser: AuthUser = {
      id: `ms:${msUser.id}`,
      email,
      name,
      isAdmin,
      isTenantUser: true,
    };

    const token = signToken(authUser);

    const response = ValidateMsTokenResponse.parse({
      token,
      user: {
        id: `ms:${msUser.id}`,
        name,
        email,
        isAdmin,
        isTenantUser: true,
        company: null,
      },
    });

    req.log.info({ msId: msUser.id, email }, "MS user authenticated");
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
