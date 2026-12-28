import { createBearerContext, createTalvyMcpHttpHandler } from "talvy/mcp";

import { findMcpGrantLogin } from "@/lib/data-access/talvy/grants";
import { runtimeFor } from "@/lib/data-access/talvy/runtime";
import { getTalvyContext, toTalvyContext } from "@/talvy/context";
import { buildApprovalUrl } from "@/talvy/discovery";

const getGrantContext = createBearerContext(async (token) => {
  const login = await findMcpGrantLogin(token);
  return login && toTalvyContext(login);
});

export async function POST(request: Request) {
  // An Authorization header decides alone. A bad token never falls back to the cookie.
  const hasCredential = request.headers.has("authorization");
  const ctx = await (hasCredential ? getGrantContext(request) : getTalvyContext(request));
  const handler = createTalvyMcpHttpHandler({
    name: "store-template",
    version: "0.1.0",
    runtime: runtimeFor(ctx),
    getContext: () => ctx,
    approvalUrl: buildApprovalUrl,
  });
  const response = await handler(request);
  if (response.status === 401) {
    // No resource_metadata: tokens come from /mcp-access, not from an OAuth server.
    response.headers.set(
      "WWW-Authenticate",
      hasCredential ? 'Bearer error="invalid_token"' : "Bearer",
    );
  }
  return response;
}
