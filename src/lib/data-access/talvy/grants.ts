import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { and, eq, gt, lte } from "drizzle-orm";

import { db } from "@/lib/db/drizzle/connection";
import { mcpGrants } from "@/lib/db/drizzle/schema/mcp-grants";
import { sessions, users } from "@/lib/db/drizzle/schema/users";

const GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** Replaces the session's previous token. Only the hash is stored, so the token is shown once. */
export async function issueMcpGrant(sessionId: string) {
  const token = `mcp_${randomBytes(32).toString("base64url")}`;
  const createdAt = new Date();
  const grant = {
    tokenHash: hashToken(token),
    expiresAt: new Date(createdAt.getTime() + GRANT_TTL_MS),
    createdAt,
  };
  await db
    .insert(mcpGrants)
    .values({ sessionId, ...grant })
    .onConflictDoUpdate({ target: mcpGrants.sessionId, set: grant });
  return { token, expiresAt: grant.expiresAt };
}

export async function revokeMcpGrant(sessionId: string) {
  await db.delete(mcpGrants).where(eq(mcpGrants.sessionId, sessionId));
}

export async function getMcpGrantExpiry(sessionId: string) {
  const [grant] = await db
    .select({ expiresAt: mcpGrants.expiresAt })
    .from(mcpGrants)
    .where(and(eq(mcpGrants.sessionId, sessionId), gt(mcpGrants.expiresAt, new Date())));
  return grant?.expiresAt ?? null;
}

/** The login behind a live token. The user is read on every call, so role changes and bans apply at once. */
export async function findMcpGrantLogin(token: string) {
  const now = new Date();
  const [login] = await db
    .select({
      sessionId: sessions.id,
      user: { id: users.id, role: users.role, banned: users.banned },
    })
    .from(mcpGrants)
    .innerJoin(sessions, eq(sessions.id, mcpGrants.sessionId))
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(
      eq(mcpGrants.tokenHash, hashToken(token)),
      gt(mcpGrants.expiresAt, now),
      gt(sessions.expiresAt, now),
    ));
  return login ?? null;
}

export async function pruneMcpGrants() {
  await db.delete(mcpGrants).where(lte(mcpGrants.expiresAt, new Date()));
}
