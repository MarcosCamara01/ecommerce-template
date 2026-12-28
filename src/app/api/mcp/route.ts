import { createTalvyMcpHttpHandler } from "talvy/mcp";

import { runtimeFor } from "@/lib/data-access/talvy/runtime";
import { getTalvyContext } from "@/talvy/context";
import { buildApprovalUrl } from "@/talvy/discovery";

export async function POST(request: Request) {
  const ctx = await getTalvyContext(request);
  const handler = createTalvyMcpHttpHandler({
    name: "store-template",
    version: "0.1.0",
    runtime: runtimeFor(ctx),
    getContext: () => ctx,
    approvalUrl: buildApprovalUrl,
  });
  return handler(request);
}
