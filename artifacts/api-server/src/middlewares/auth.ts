import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";

const _jwtSecretRaw = process.env.SESSION_SECRET;
if (!_jwtSecretRaw) {
  throw new Error("SESSION_SECRET environment variable is required but not set. Server startup aborted.");
}
const JWT_SECRET: string = _jwtSecretRaw;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  isAdmin: boolean;
  isTenantUser: boolean;
  company?: string | null;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const token = authHeader.slice(7);
  let decoded: AuthUser;
  try {
    decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  // Tenant (Microsoft SSO) users: re-check isAdmin from DB so promotion/demotion
  // takes effect on the next request without requiring re-login.
  if (decoded.isTenantUser) {
    const [row] = await db
      .select({ isAdmin: usersTable.isAdmin })
      .from(usersTable)
      .where(eq(usersTable.email, decoded.email.toLowerCase()))
      .limit(1);
    if (row) {
      decoded.isAdmin = row.isAdmin;
    }
  } else {
    // For ALL guest accounts (including those whose token claims isAdmin), re-check
    // both isAdmin and approvalStatus from the DB on every request so that demotion
    // and revocation take effect immediately without waiting for token expiry.
    const numericId = Number(decoded.id);
    if (Number.isFinite(numericId)) {
      const [row] = await db
        .select({ isAdmin: usersTable.isAdmin, approvalStatus: usersTable.approvalStatus })
        .from(usersTable)
        .where(eq(usersTable.id, numericId))
        .limit(1);
      if (!row) {
        res.status(401).json({ error: "Account no longer exists", code: "account_not_found" });
        return;
      }
      if (!row.isAdmin && row.approvalStatus !== "approved") {
        const code = row.approvalStatus === "pending" ? "account_pending" : "account_rejected";
        const error = row.approvalStatus === "pending"
          ? "Your account is awaiting admin approval."
          : "Your account is not approved.";
        res.status(403).json({ error, code });
        return;
      }
      decoded.isAdmin = row.isAdmin;
    }
  }

  (req as AuthRequest).user = decoded;
  next();
}

// Like requireAuth but never rejects: if a valid Bearer token is present it
// populates req.user (from the token claims, no DB re-check), otherwise it
// simply continues unauthenticated. Used for public endpoints that tailor
// their response to the caller (e.g. hiding guest-restricted rooms from guests).
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    next();
    return;
  }
  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
    (req as AuthRequest).user = decoded;
  } catch {
    // Ignore invalid/expired tokens for optional auth.
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!(req as AuthRequest).user?.isAdmin) {
    res.status(403).json({ error: "Forbidden: admin access required" });
    return;
  }
  next();
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: "7d" });
}
