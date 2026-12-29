import "server-only";

import type { TalvyContext } from "talvy/core";
import { createBearerContext } from "talvy/mcp";

import { findMcpGrantLogin } from "@/lib/data-access/talvy/grants";
import { auth } from "@/utils/auth";

interface Login {
  sessionId: string;
  user: { id: string; role?: string | null; banned?: boolean | null };
}

export function toTalvyContext({ sessionId, user }: Login): TalvyContext | null {
  if (user.banned) return null;
  return {
    tenantId: "store",
    userId: user.id,
    sessionId,
    roles: (user.role ?? "user").split(",").map((role) => role.trim()),
  };
}

/** The signed-in browser. Reads the session cookie only, so a Bearer token never gets here. */
export async function getTalvyContext(
  request: Pick<Request, "headers">,
): Promise<TalvyContext | null> {
  const login = await auth.api.getSession({ headers: request.headers });
  return login && toTalvyContext({ sessionId: login.session.id, user: login.user });
}

const getGrantContext = createBearerContext(async (token) => {
  const login = await findMcpGrantLogin(token);
  return login && toTalvyContext(login);
});

/**
 * Resolves either a verified Bearer grant or a browser session cookie.
 * When an Authorization header is present, it decides alone and never falls back to the cookie.
 */
export async function resolveAgentRequestContext(
  request: Request,
): Promise<{ ctx: TalvyContext | null; hasAuthorizationHeader: boolean }> {
  const hasAuthorizationHeader = request.headers.has("authorization");
  const ctx = await (hasAuthorizationHeader
    ? getGrantContext(request)
    : getTalvyContext(request));
  return { ctx, hasAuthorizationHeader };
}

export function catalogReader(): TalvyContext {
  return {
    tenantId: "catalog",
    userId: "public",
    sessionId: crypto.randomUUID(),
    roles: [],
  };
}
