import "server-only";

import type { TalvyContext } from "talvy/core";

import { auth } from "@/utils/auth";

export async function getTalvyContext(
  request: Pick<Request, "headers">,
): Promise<TalvyContext | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user?.id || !session.session?.id || session.user.banned) {
    return null;
  }
  return {
    tenantId: "store",
    userId: session.user.id,
    sessionId: session.session.id,
    roles: (session.user.role ?? "user").split(",").map((role) => role.trim()),
  };
}

export function catalogReader(): TalvyContext {
  return {
    tenantId: "catalog",
    userId: "public",
    sessionId: crypto.randomUUID(),
    roles: [],
  };
}
