import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { McpAccessForm, type McpAccess } from "@/components/talvy/McpAccessForm";
import { getCanonicalAppOrigin } from "@/lib/app-origin";
import { authPageHref } from "@/lib/auth/email-flows";
import {
  getMcpGrantExpiry,
  issueMcpGrant,
  revokeMcpGrant,
} from "@/lib/data-access/talvy/grants";
import { getTalvyContext } from "@/talvy/context";

export const metadata = { title: "MCP access | Ecommerce Template" };

async function requireBrowserSession() {
  const caller = await getTalvyContext({ headers: await headers() });
  if (!caller) redirect(authPageHref("signIn", { redirect: "/mcp-access" }));
  return caller.sessionId;
}

async function updateAccess(_previous: McpAccess, form: FormData): Promise<McpAccess> {
  "use server";
  const sessionId = await requireBrowserSession();
  if (form.get("intent") === "revoke") {
    await revokeMcpGrant(sessionId);
    return { status: "none" };
  }
  const { token, expiresAt } = await issueMcpGrant(sessionId);
  return { status: "issued", token, expiresAt: expiresAt.toISOString() };
}

async function AccessForm() {
  const expiresAt = await getMcpGrantExpiry(await requireBrowserSession());
  return (
    <McpAccessForm
      action={updateAccess}
      endpoint={`${getCanonicalAppOrigin()}/api/mcp`}
      initial={expiresAt ? { status: "active", expiresAt: expiresAt.toISOString() } : { status: "none" }}
    />
  );
}

export default function McpAccessPage() {
  return (
    <section className="mx-auto max-w-lg py-16">
      <h1 className="text-lg font-semibold">MCP access</h1>
      <p className="mt-4 text-sm">
        A token lets an assistant outside this browser read your store data and change your cart.
        Irreversible actions still wait for you to approve them here. Signing out revokes the token.
      </p>
      <Suspense>
        <AccessForm />
      </Suspense>
    </section>
  );
}
