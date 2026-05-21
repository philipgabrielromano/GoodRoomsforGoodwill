import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";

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

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
    (req as AuthRequest).user = decoded;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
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
