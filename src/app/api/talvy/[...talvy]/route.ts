import type { NextRequest } from "next/server";
import { createTalvyHandler, type TalvyNextRouteContext } from "talvy/next";

import { runtimeFor } from "@/lib/data-access/talvy/runtime";
import { catalogReader, getTalvyContext } from "@/talvy/context";
import { buildApprovalUrl } from "@/talvy/discovery";

const reads = new Set(["query", "expand"]);
const agentRoutes = new Set([...reads, "action", "confirmations"]);

async function handle(request: NextRequest, route: TalvyNextRouteContext) {
  const { talvy = [] } = await route.params;
  const [segment] = talvy;
  // Only the approval page can consume a confirmation. Never mount RPC /confirm.
  if (talvy.length !== 1 || !agentRoutes.has(segment)) {
    return new Response(null, { status: 404 });
  }
  const ctx = await getTalvyContext(request);
  const runtime = runtimeFor(ctx);
  const handler = createTalvyHandler({
    runtime,
    getContext: () => {
      if (ctx || !reads.has(segment)) return ctx;
      return catalogReader();
    },
    requireOrigin: true,
    approvalUrl: buildApprovalUrl,
    afterActionCard: async (caller, entity) => {
      const { card } = await runtime.query(caller, entity, {}, { recordUiEvent: false });
      return card;
    },
  });
  return request.method === "GET" ? handler.GET(request, route) : handler.POST(request, route);
}

export { handle as GET, handle as POST };
