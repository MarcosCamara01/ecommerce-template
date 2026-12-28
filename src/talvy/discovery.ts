import "server-only";

import { createNextDiscoveryHandler } from "talvy/next";

import { getCanonicalAppOrigin } from "@/lib/app-origin";
import { runtimeFor } from "@/lib/data-access/talvy/runtime";
import { catalogReader, resolveAgentRequestContext } from "./context";

export async function handleTalvyDiscovery(request: Request) {
  const { ctx, hasAuthorizationHeader } = await resolveAgentRequestContext(request);
  if (hasAuthorizationHeader && !ctx) {
    return new Response(
      JSON.stringify({
        error: { code: "UNAUTHORIZED", message: "Invalid or expired Bearer token" },
      }),
      {
        status: 401,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "private, no-store",
          "WWW-Authenticate": 'Bearer error="invalid_token"',
        },
      },
    );
  }
  const discover = createNextDiscoveryHandler(runtimeFor(ctx), {
    name: "Store Template",
    description: "Browse the store catalog. Sign in for your cart and orders.",
    origin: getCanonicalAppOrigin(),
    authSchemes: ["cookie", "bearer"],
    getContext: () => ctx ?? catalogReader(),
    notes: "Only active products are public via cookie-less POST /api/talvy/query. Signed-in browsers use cookies on /api/talvy or /api/mcp. External clients with a Bearer token (created at /mcp-access) authenticate /llms.txt, /.well-known/talvy.json, and POST /api/mcp only (never /api/talvy).",
    manifestPath: "/.well-known/talvy.json",
    llmsPath: "/llms.txt",
    mcpPath: "/api/mcp",
    serverCardPath: "/.well-known/mcp/server-card.json",
    rpcPath: "/api/talvy",
  });
  const response = await discover(request);
  if (!response) return new Response(null, { status: 404 });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export function buildApprovalUrl(confirmationId: string) {
  return new URL(
    `/approvals/${encodeURIComponent(confirmationId)}`,
    getCanonicalAppOrigin(),
  ).href;
}
