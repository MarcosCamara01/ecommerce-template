# MCP servers, approvals and WebMCP

- [MCP over HTTP](#mcp-over-http)
- [Sign-in for ChatGPT](#sign-in-for-chatgpt)
- [Approving actions staged over MCP](#approving-actions-staged-over-mcp)
- [MCP over stdio](#mcp-over-stdio)
- [Discovery manifest](#discovery-manifest)
- [WebMCP](#webmcp)

## MCP over HTTP

In Next.js, `npx @talvy/cli init` writes this route, a first `mcp-context.ts` and the approval page. On another server, the handler is the same function from `Request` to `Response`.

```ts
// src/app/api/mcp/route.ts
import { createTalvyMcpHttpHandler } from "@talvy/mcp";
import { getMcpContext } from "@/talvy/mcp-context";
import { talvyRuntime } from "@/talvy/runtime";

const handler = createTalvyMcpHttpHandler({
  name: "acme-catalog",
  version: "1.0.0",
  runtime: talvyRuntime,
  getContext: getMcpContext,
  // An agent gets this link with every action that needs approval, so it can pass it on.
  approvalUrl: (id) => `${process.env["APP_URL"] ?? "http://localhost:3000"}/approvals/${id}`,
});

// Clients may also GET a stream of messages from the server. Talvy has none to send, so Next.js answers 405.
export { handler as POST };
```

MCP clients send a bearer token, not the browser's cookie, so they need their own context function. Look the token up on the server and take the tenant, user and roles from that record. Store only a hash of the token.

```ts
// src/talvy/mcp-context.ts
import type { TalvyContext } from "@talvy/core";
import { findMcpToken } from "@/lib/mcp-tokens";

// One fixed value for all MCP traffic. The store also keys on tenant and user, so people never share a session.
export const MCP_SESSION_ID = "mcp";

export async function getMcpContext(req: Request): Promise<TalvyContext | null> {
  const bearer = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const token = bearer === undefined ? null : await findMcpToken(bearer);
  if (!token?.orgId) return null;
  return {
    tenantId: token.orgId,
    userId: token.userId,
    sessionId: MCP_SESSION_ID,
    roles: [token.role],
  };
}
```

If the app has no such tokens yet, this is all they need. Put the table in the schema of the app and migrate:

```ts
// src/lib/mcp-tokens.ts
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { members } from "@/db/schema";

export const mcpTokens = pgTable("mcp_tokens", {
  id: text("id").primaryKey(),
  hash: text("hash").notNull().unique(),
  orgId: text("org_id").notNull(),
  userId: text("user_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** Show the result once. Only its hash is kept. */
export async function createMcpToken(owner: { orgId: string; userId: string }): Promise<string> {
  const token = `mcp_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  await db.insert(mcpTokens).values({ ...owner, id: randomUUID(), hash: hashOf(token), expiresAt });
  return token;
}

export async function findMcpToken(token: string) {
  // The role comes from today's membership, so a token ends when its person leaves the organization.
  const [found] = await db
    .select({ orgId: members.orgId, userId: members.userId, role: members.role })
    .from(mcpTokens)
    .innerJoin(members, and(eq(members.orgId, mcpTokens.orgId), eq(members.userId, mcpTokens.userId)))
    .where(and(eq(mcpTokens.hash, hashOf(token)), gt(mcpTokens.expiresAt, new Date())));
  return found ?? null;
}

/** With the person's own ids from the web login, so that nobody deletes somebody else's token. */
export async function deleteMcpToken(owner: { orgId: string; userId: string }, id: string): Promise<void> {
  await db
    .delete(mcpTokens)
    .where(and(eq(mcpTokens.id, id), eq(mcpTokens.orgId, owner.orgId), eq(mcpTokens.userId, owner.userId)));
}
```

Then add a page where a signed-in person creates a token, sees it once with the address of `/api/mcp`, and deletes it.

- **Make a token that only opens `/api/mcp`.** Don't hand out the API keys of an app that has them, unless they can only read. With a key that may delete, the agent can call your API directly, and nobody approves anything.
- **Don't generate `sessionId` per request.** Each MCP call is a separate HTTP request, so a random id makes every `ref` fail with `UNKNOWN_REF` and every approval with `NOT_FOUND`.
- An argument that a tool doesn't have fails, and the error lists the valid ones. A model that misspells a filter can correct itself.
- Tools that only read say so with `readOnlyHint`. Clients that ask before every write, such as ChatGPT, run those without asking.
- **UI cards stay out of model context.** `_talvyCard` is stripped from both `content` and `structuredContent`, placed in `_meta.talvyCard`, and omitted in auto mode when known client capabilities lack MCP Apps support. When capabilities are unknown, auto mode includes the card. MCP resource listing and reads check each entity's `authorizeRead` before exposing its UI resource.
- **Leave `optimization.deduplicate` off.** All of a person's MCP conversations share one Talvy session. With it on, unchanged rows from an earlier conversation are moved into `seenIds` instead of `rows`.

Check it without a client. Both headers are required:

```bash
curl -s http://localhost:3000/api/mcp \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

To connect Claude Code: `claude mcp add --transport http acme https://app.example.com/api/mcp --header "Authorization: Bearer $TOKEN"`.

## Sign-in for ChatGPT

ChatGPT takes no fixed token. It sends each person to a sign-in page and gets a token for them, with OAuth. Use the same for a team on claude.ai, where everyone would share a fixed token.

Two things have to exist before you write code, so ask the user about them. The app needs a public HTTPS address. The sign-in provider has to support PKCE with `S256`, put the address of the MCP server into the token as its audience, and sign tokens as JWT.

Say where people sign in:

```ts
// src/app/.well-known/oauth-protected-resource/api/mcp/route.ts
import { connection } from "next/server";

export async function GET() {
  // Read the variables while the server runs, not while it builds.
  await connection();
  return Response.json({
    resource: `${process.env["APP_URL"]}/api/mcp`,
    authorization_servers: [process.env["AUTH_ISSUER"]],
  });
}
```

Point every 401 there with one more option of `createTalvyMcpHttpHandler`:

```ts
// src/app/api/mcp/route.ts, inside createTalvyMcpHttpHandler
  resourceMetadataUrl: `${process.env["APP_URL"]}/.well-known/oauth-protected-resource/api/mcp`,
```

Then check the tokens, with `jose` from npm, and pass this function as `getContext`:

```ts
// src/talvy/mcp-oauth.ts
import type { TalvyContext } from "@talvy/core";
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { findMember } from "@/lib/auth";
import { MCP_SESSION_ID } from "./mcp-context";

let keys: JWTVerifyGetKey | undefined;

export async function getOAuthContext(req: Request): Promise<TalvyContext | null> {
  const token = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  if (token === undefined) return null;

  const { APP_URL, AUTH_ISSUER, AUTH_JWKS_URL } = process.env;
  if (!APP_URL || !AUTH_ISSUER || !AUTH_JWKS_URL) throw new Error("Set APP_URL, AUTH_ISSUER and AUTH_JWKS_URL");
  keys ??= createRemoteJWKSet(new URL(AUTH_JWKS_URL));
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: AUTH_ISSUER,
      // Without this, a token that the person gave to any other app would open this one.
      audience: `${APP_URL}/api/mcp`,
      requiredClaims: ["sub", "exp"],
    });
    if (typeof payload.sub !== "string" || !payload.sub) return null;
    const member = await findMember(payload.sub);
    if (!member?.orgId) return null;
    return { tenantId: member.orgId, userId: member.userId, sessionId: MCP_SESSION_ID, roles: [member.role] };
  } catch (error) {
    if (!(error instanceof errors.JOSEError)) throw error;
    // Expired, meant for another app, or not signed by the provider. The message says which.
    console.warn("Refused a token:", error.message);
    return null;
  }
}
```

The user connects it at chatgpt.com/plugins with the plus button and **Add custom MCP server**.

## Approving actions staged over MCP

By default an irreversible action returns `awaiting_human_confirmation`. Give the person a link to the approval page. The agent can check the decision with `talvy_check`.

Set `elicitation: true` on a server only if you trust the client to show the form to a person. An explicit yes approves the request. A decline, cancellation or explicit no refuses it. If the request is aborted mid-flight or the client has no form support, it stays pending and falls back to `approvalUrl(id)` or `/approvals/<id>`. Use an absolute URL when the client runs outside the app.

```tsx
// src/app/approvals/[id]/page.tsx
import { isTalvyError, type ApprovalReport, type TalvyContext } from "@talvy/core";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getTalvyContext } from "@/talvy/context";
import { MCP_SESSION_ID } from "@/talvy/mcp-context";
import { talvyRuntime } from "@/talvy/runtime";

// Under "no-referrer", which some sites send with every page, browsers hide where a form comes from and Next.js refuses it.
export const metadata = { referrer: "same-origin" } as const;

// Why an approval didn't go through. Only a code travels in the URL, so nobody can craft a link with their own text.
const PROBLEMS: ReadonlyMap<string, string> = new Map([
  ["CONFIRMATION_INVALID", "Not done. The record changed after this was requested. Ask your assistant to try again."],
  ["FORBIDDEN", "Not done. You don't have permission to approve this."],
  ["NOT_FOUND", "Not done. The record is gone, or you can no longer see it."],
  ["GUARD", "Not done. The record is not in a state that allows it."],
]);

/** Anybody can write the code in the URL, so it only adds a reason while the server says that nothing ran. */
function describeState({ status, note }: ApprovalReport, result: string | undefined): string | null {
  if (status !== "waiting") return note;
  return result === undefined ? null : (PROBLEMS.get(result) ?? "Not done. Try again.");
}

// The person's own web login, in the session where agents leave their requests.
async function getApprover(): Promise<TalvyContext> {
  const ctx = await getTalvyContext({ headers: await headers() });
  if (ctx === null) redirect("/login");
  return { ...ctx, sessionId: MCP_SESSION_ID };
}

interface ApprovalProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string }>;
}

async function Approval({ params, searchParams }: ApprovalProps) {
  const { id } = await params;
  const { result } = await searchParams;
  const approver = await getApprover();
  const request = await talvyRuntime.store.getConfirmation(approver, id);
  if (request === null) notFound();
  const report = await talvyRuntime.checkApproval(approver, id);

  async function approve() {
    "use server";
    const caller = await getApprover();
    let outcome = "done";
    try {
      const { status } = await talvyRuntime.confirmAction(caller, id);
      if (status === "guard_rejected") outcome = "GUARD";
      // Only actions that call another service answer this.
      if (status === "outcome_unknown") outcome = "UNKNOWN";
    } catch (error) {
      if (!isTalvyError(error)) throw error;
      outcome = error.code;
    }
    if (outcome !== "done" && (await talvyRuntime.checkApproval(caller, id)).status === "waiting") {
      await talvyRuntime.cancelConfirmation(caller, id);
    }
    redirect(`/approvals/${id}?result=${outcome}`);
  }

  async function refuse() {
    "use server";
    await talvyRuntime.cancelConfirmation(await getApprover(), id);
    redirect(`/approvals/${id}?result=refused`);
  }

  const message = describeState(report, result);
  return (
    <form action={approve}>
      <p>{request.summary}</p>
      {message !== null && <p role="status">{message}</p>}
      {report.status === "waiting" && (
        <>
          <button>Approve</button>
          <button formAction={refuse}>Refuse</button>
        </>
      )}
    </form>
  );
}

// Next.js with `cacheComponents` only lets a page read the request inside Suspense.
export default function ApprovalPage(props: ApprovalProps) {
  return (
    <Suspense>
      <Approval {...props} />
    </Suspense>
  );
}
```

- Send `Content-Security-Policy: frame-ancestors 'none'` for `/approvals/*`.
- `maxBodyBytes` limits a request body on the HTTP and MCP handlers. The default is 1 MiB, and a longer one gets a 413. An MCP batch holds at most ten messages.
- The page only finds a request when `getTalvyContext` and `getMcpContext` return the same `tenantId` and `userId`. Otherwise it says "not found".
- **In an app with the Pages Router,** this page still works, because `app/` can sit next to `pages/`. If it has to live in `pages/`, call `getConfirmation` in `getServerSideProps` and `confirmAction` in an API route that takes only `POST`, with the person's web login in both. Never open that route to API keys or MCP tokens.
- On another server, put `<meta name="referrer" content="same-origin">` in this page. If the app sends `Referrer-Policy: no-referrer`, browsers post the form with `Origin: null`, and `validateOrigin` refuses the person's own click.
- Approvals expire after 5 minutes. MCP users have to switch apps, so raise `confirmationTtlMs` in `createTalvyRuntime`, for example to `15 * 60_000`.
- The approval is only as strong as the web login. An agent with a shell or a browser can approve its own request if it can sign in as the person, for example through a demo login. Tell the user when that's the case.
- `runtime.cancelConfirmation(ctx, id, reason)` requires the original tenant, user and session. A refusal makes `talvy_check` return `refused`. A consumed approval with no receipt can still be running. Do not retry it.
- Don't rely on the Confirm button inside MCP Apps cards. A card in someone else's MCP host runs on another origin, where it has no session cookie and the RPC route refuses it.

## MCP over stdio

For a local server started by the client. It acts as one fixed user, so take the identity from the environment and refuse to start without it.

```ts
// scripts/mcp-stdio.mts
import { startTalvyMcpStdio } from "@talvy/mcp";
import { MCP_SESSION_ID } from "@/talvy/mcp-context";
import { talvyRuntime } from "@/talvy/runtime";

const tenantId = process.env["TALVY_TENANT_ID"];
const userId = process.env["TALVY_USER_ID"];
if (!tenantId || !userId) throw new Error("Set TALVY_TENANT_ID and TALVY_USER_ID");

await startTalvyMcpStdio({
  name: "acme-catalog",
  version: "1.0.0",
  runtime: talvyRuntime,
  resolveContext: () => ({ tenantId, userId, sessionId: MCP_SESSION_ID, roles: ["member"] }),
});
```

```bash
claude mcp add acme -e TALVY_TENANT_ID=org_a -e TALVY_USER_ID=alice -- npx tsx scripts/mcp-stdio.mts
```

stdout carries the protocol. Log with `console.error`, or the client drops the connection.

## Discovery manifest

In Next.js, `npx @talvy/cli init` writes this route too. Elsewhere, use `createTalvyWellKnownFetchHandler` as in [web-components.md](web-components.md#mounting-the-handler).

```ts
// src/app/.well-known/talvy.json/route.ts
import { createTalvyWellKnownHandler } from "@talvy/next";
import { getTalvyContext } from "@/talvy/context";
import { talvyRuntime } from "@/talvy/runtime";

export const GET = createTalvyWellKnownHandler({
  runtime: talvyRuntime,
  getContext: getTalvyContext,
  name: "Acme Catalog",
  description: "Product catalog with supplier details",
  endpoints: { rpc: "/api/talvy", mcp: "/api/mcp" },
});
```

The manifest lists entity names, exposed fields, filters and actions, never rows. Both handlers require a session by default. Only set `requireAuthForCatalog: false` for a public catalog. Pass `getContext` and an optional `resourceMetadataUrl` to `createTalvyWellKnownHandler` (or `createTalvyWellKnownFetchHandler`) to fail closed with `401` and RFC 9728 `WWW-Authenticate` when unauthenticated. Hide an action with `discoverable: false` in `defineAction`, or with `includeAction`. Leave `endpoints.mcp` out if there is no MCP route.

### Auth-safe `/llms.txt`, RFC 8288 `Link`, RFC 9728 and Talvy server cards

Use `createDiscoveryHandler` from `@talvy/core` (or `createNextDiscoveryHandler` and `withTalvyDiscoveryHeaders` from `@talvy/next`) to serve `/.well-known/talvy.json` (fail-closed by default), `/llms.txt`, `/.well-known/mcp/server-card.json`, optional `/.well-known/oauth-protected-resource`, and optional `Accept: text/markdown` negotiation on HTML paths. Pass `resourceMetadataUrl` (and optional `discoveryLinkHeader`) to `createTalvyFetchHandler` or `createTalvyHandler` so `401` RPC responses emit the same RFC 9728 challenge. Keep names, descriptions, paths and OAuth metadata safe to publish. The default handlers withhold the runtime catalog until the caller signs in.

```ts
// src/talvy/discovery.ts
import {
  buildDiscoveryLinkHeader,
  createDiscoveryHandler,
  renderTalvyHeadLinks,
} from "@talvy/core";
import { getTalvyContext } from "@/talvy/context";
import { talvyRuntime } from "@/talvy/runtime";

export const handleDiscovery = createDiscoveryHandler(talvyRuntime, {
  name: "Acme Catalog",
  description: "Product catalog API",
  origin: process.env["APP_URL"] ?? "http://localhost:3000",
  getContext: getTalvyContext,
  negotiatePaths: ["/"],
});

export const linkHeader = buildDiscoveryLinkHeader();
export const headLinks = renderTalvyHeadLinks();
```

## WebMCP

The default `mode: "entity"` registers per-entity tools in the browser. It needs the RPC route and the manifest. For paginated or multi-entity apps, pass `mode: "compact"` to register 3 tools (`talvy_query`, `talvy_act`, `talvy_check`) wired to `/api/talvy/query`, `/api/talvy/action`, and read-only `/api/talvy/confirmations` instead of per-entity tools. Compact queries need the default compact runtime. Pass `fetch` and `headers` directly to registration because compact mode uses only the endpoint of a supplied client. Use `getModelContext` from `@talvy/client/webmcp` to inspect `document.modelContext ?? navigator.modelContext`.

```tsx
// src/components/webmcp-tools.tsx
"use client";

import { createTalvyClient } from "@talvy/client";
import { registerTalvyWebMcp } from "@talvy/client/webmcp";
import type { PendingConfirmationView } from "@talvy/core/client";
import { useEffect, useState } from "react";

const client = createTalvyClient();

export function WebMcpTools() {
  const [requests, setRequests] = useState<readonly PendingConfirmationView[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    registerTalvyWebMcp({
      client,
      signal: controller.signal,
      onConfirmationRequired: (next) => setRequests((waiting) => [...waiting, next]),
    }).catch((error: unknown) => console.error("WebMCP registration failed", error));
    return () => controller.abort();
  }, []);

  const [request] = requests;
  if (request === undefined) {
    return notice === null ? null : <p role="status">{notice}</p>;
  }
  return (
    <div key={request.confirmationId} role="alertdialog" aria-label="Approve agent action">
      <p>{request.summary}</p>
      <button
        onClick={async () => {
          try {
            const { result } = await client.confirm(request.confirmationId);
            setRequests((waiting) => waiting.slice(1));
            if (result.status === "outcome_unknown") {
              setNotice("Nobody knows whether this was done. Check the record before you try again.");
            } else if (result.status === "guard_rejected") {
              setNotice(`Not done. ${result.reason}`);
            } else {
              setNotice("Approved and done.");
            }
          } catch (error) {
            setRequests((waiting) => waiting.slice(1));
            setNotice(error instanceof Error ? error.message : "Not done.");
          }
        }}
      >
        Approve
      </button>
      <button onClick={() => setRequests((waiting) => waiting.slice(1))}>Dismiss</button>
    </div>
  );
}
```

- **Abort the `signal` in the cleanup.** React strict mode runs the effect again before the first registration ends, and a browser refuses a second tool with the same name. `dispose()` from the result comes too late for that. It is meant for pages without effects.
- **Test it in a real browser, not with a stand-in for the API.** In Chrome, turn on `chrome://flags/#enable-webmcp-testing`. Start Playwright's Chromium with `--enable-features=WebMCP`. Then `await document.modelContext.getTools()` lists the tools, and `document.modelContext.executeTool(tool, {})` runs one like an agent would.
- Visitors only have it if the site takes part in Chrome's WebMCP origin trial. Tell the user that they need a token for their domain. Everywhere else the component does nothing, and the result says `supported: false`.
- Talvy registers on `document.modelContext`, tested up to Chromium 161. The WebMCP draft is moving that to `window.toolManager`. If a newer browser reports `supported: false`, look for an update of `@talvy/client`.
- When a call fails, the agent gets `{ isError: true, error: { code, message, hint } }`, so it can correct itself.
- Tools are named per action here (`products_archive`), unlike MCP and the AI SDK (`talvy_act` or `products_act` with `action: "archive"`).
- Cards and lists on the page don't notice what an agent changes. Reload them after a write; [web-components.md](web-components.md#webmcp-without-react) shows one way.
- Some page has to handle `onConfirmationRequired`. Otherwise irreversible actions stay staged until they expire.

### Automated browsers without WebMCP

Call `registerTalvyAgentSurface` from `@talvy/client` for automated browsers without WebMCP. By default it requires `navigator.webdriver === true`, respects `?talvy_ui=human`, and skips browsers with a supported WebMCP host on `document` or `navigator`. A `401` from `/.well-known/talvy.json` leaves the page unchanged. Supplying `manifest` skips that request.

When active, it attaches a frozen `window.talvy` API with `describe`, `query`, `act`, and read-only `check`. It never exposes `confirm`. Each RPC sends `x-talvy-source: webmcp`. Use direct URLs without redirects. By default it hides existing HTML children of the current document's target (usually `document.body`) in place, except scripts, styles, templates and noscript elements. It adds a three-line guide from `formatAgentSurfaceGuide` and a **Switch to standard UI** button. Switching restores the page and keeps the API active. Use `mode: "api-only"` to leave the DOM untouched. Abort the signal or call `dispose()` on teardown before reusing the global name or mounted target.

```ts
import { registerTalvyAgentSurface } from "@talvy/client";

const controller = new AbortController();

await registerTalvyAgentSurface({
  mode: "surface",
  signal: controller.signal,
  approvalUrl: (id) => `/approvals/${encodeURIComponent(id)}`,
});
```

Playwright and Selenium can set `navigator.webdriver` to `true`. Disable `registerTalvyAgentSurface` in E2E test builds, append `?talvy_ui=human`, or pass `mode: "api-only"` so UI tests still see the standard DOM.
