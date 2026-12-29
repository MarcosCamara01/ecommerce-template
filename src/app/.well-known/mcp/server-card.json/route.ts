import { connection } from "next/server";
import { buildMcpServerCard } from "talvy/core";

import { getCanonicalAppOrigin } from "@/lib/app-origin";

export async function GET() {
  await connection();
  return Response.json(
    buildMcpServerCard({
      name: "store-template",
      version: "0.1.0",
      endpoint: `${getCanonicalAppOrigin()}/api/mcp`,
      authSchemes: ["cookie", "bearer"],
    }),
    { headers: { "Cache-Control": "no-store" } },
  );
}
