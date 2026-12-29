import { createTalvyMcpHttpHandler } from "talvy/mcp";

import { runtimeFor } from "@/lib/data-access/talvy/runtime";
import { resolveAgentRequestContext } from "@/talvy/context";
import { buildApprovalUrl } from "@/talvy/discovery";

export async function POST(request: Request) {
  const { ctx, hasAuthorizationHeader } = await resolveAgentRequestContext(request);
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
      hasAuthorizationHeader ? 'Bearer error="invalid_token"' : "Bearer",
    );
  }
  return response;
}
