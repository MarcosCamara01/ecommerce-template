import { type NextRequest, NextResponse } from "next/server";

import { pruneTalvySessions } from "@/lib/data-access/talvy/runtime";
import { internalCredentialFailure } from "@/lib/http/internal-route";

export async function GET(request: NextRequest) {
  const credentialFailure = internalCredentialFailure(request.headers);
  if (credentialFailure) return credentialFailure;
  await pruneTalvySessions();
  return NextResponse.json(
    { pruned: true },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
