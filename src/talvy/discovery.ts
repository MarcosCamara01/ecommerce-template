import "server-only";

import { createNextDiscoveryHandler } from "talvy/next";

import { getCanonicalAppOrigin } from "@/lib/app-origin";
import { runtimeFor } from "@/lib/data-access/talvy/runtime";
import { catalogReader, getTalvyContext } from "./context";

export async function handleTalvyDiscovery(request: Request) {
  const ctx = await getTalvyContext(request);
  const discover = createNextDiscoveryHandler(runtimeFor(ctx), {
    name: "Store Template",
    description: "Browse the store catalog. Sign in for your cart and orders.",
    origin: getCanonicalAppOrigin(),
    authSchemes: ["cookie", "bearer"],
    getContext: () => ctx ?? catalogReader(),
    notes: "Only active products are public. MCP and all actions require a store session. A client outside the browser sends MCP requests with a Bearer token that its user creates at /mcp-access.",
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
