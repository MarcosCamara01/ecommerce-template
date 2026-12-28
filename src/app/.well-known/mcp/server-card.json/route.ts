import { buildMcpServerCard } from "talvy/core";

import { getCanonicalAppOrigin } from "@/lib/app-origin";

export function GET() {
  return Response.json(buildMcpServerCard({
    name: "store-template",
    version: "0.1.0",
    endpoint: `${getCanonicalAppOrigin()}/api/mcp`,
    authSchemes: ["cookie", "bearer"],
  }));
}
