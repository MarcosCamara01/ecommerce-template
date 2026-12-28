---
name: talvy
description: Talvy (@talvy/* packages) gives AI agents and people safe access to an app's own data, in Drizzle, Prisma or behind an API. Load this skill first, before reading the code, whenever a TypeScript web app should let an AI assistant, chat or agent read or change its data. That covers making a Next.js app agent-friendly, an MCP server on top of the app's database or services, a Vercel AI SDK chat that looks up records and shows them as interactive cards or tables, human approval before an agent deletes, refunds or cancels something, talvy-card web components, WebMCP for browser agents, /.well-known/talvy.json, scoring how ready an app is for agents, and measuring browser automation against MCP. Also use it for everything that involves Talvy, such as adding or changing entities, actions, relations or cards, and for errors like TalvyError, UNKNOWN_REF or "Row failed exposed schema validation". Not for MCP servers without an app behind them, plain Drizzle or Prisma work, or chats that never touch app data.
---

# Talvy v0.8.1

Talvy turns database tables, or the rows of an API, into typed **entities**. One runtime then serves every channel from them: AI SDK tools, an MCP server, clickable cards, WebMCP and a discovery manifest.

Field allowlists, row scoping and human approval all live in the entity, so every channel inherits them. So does every mistake. Spend your care there; the channels are thin wrappers.

## Pick the channels

Build only what the user asked for, then read the matching reference before writing code.

| The user wants | Build | Read |
| --- | --- | --- |
| An AI SDK chat that reads data and shows cards | Entities, RPC route, chat route, provider | [references/nextjs.md](references/nextjs.md) |
| Claude, Cursor or another MCP client on their data | Entities, MCP route or stdio, approval page for irreversible actions | [references/mcp-webmcp.md](references/mcp-webmcp.md) |
| Browser agents (WebMCP, `/.well-known/talvy.json`, `/llms.txt`, RFC 8288/9728, Talvy server cards) | Entities, RPC route, discovery handler, compact WebMCP registration | [references/mcp-webmcp.md](references/mcp-webmcp.md) |
| Cards in HTML, Vue, Astro or Angular, or a server that isn't Next.js | Entities, `createTalvyFetchHandler`, `<talvy-card>` | [references/web-components.md](references/web-components.md) |
| Data from an API instead of a database, or permissions and writes in another service | `createSourceEntity`, async `scope`, `execution: "external"`, standalone actions | [references/services.md](references/services.md) |
| The assistant to know what a person checked or picked on the page | `useAgentState` | [references/nextjs.md](references/nextjs.md#selections-the-agent-can-see) |
| Numbers for browser automation vs MCP | `talvy.benchmark.mjs` | [references/benchmark.md](references/benchmark.md) |
| To know how ready the app is for agents | Nothing. Run `npx @talvy/cli audit` | [references/security-checklist.md](references/security-checklist.md#audit) |
| A `TalvyError` or odd behavior fixed | Start from the symptom table | [references/troubleshooting.md](references/troubleshooting.md) |

Any task that touches entities on a database also needs [references/databases.md](references/databases.md): session tables, column types and the differences between Postgres, SQLite, MySQL and Prisma. Before you call the work done, go through [references/security-checklist.md](references/security-checklist.md).

## Workflow

1. **Look first.** Find the ORM and driver, the schema file, how the app identifies the signed-in user and their tenant, and how migrations run. `npx @talvy/cli init --dry-run` lists the columns it would hide and who could read each table. `npx @talvy/cli audit` finds API routes that already return private columns.
2. **Decide what is exposed.** For each table, write down the fields, the scope column, the relations, and the actions with their risk. If you can't tell whether a field is private, leave it out and tell the user.
3. **Write the core:** context, entities, runtime (below).
4. **Choose storage.** The default needs no migration. Use `init --database` for production. `references/databases.md` has the recipe for each ORM. To try Talvy before any migration, use `createMemorySessionStore()` from `@talvy/core`. It lives in one process and loses every pending approval on a restart, so tell the user and replace it before the app goes online.
5. **Wire the channels** from the table above.
6. **Prove it.** Run `tsc --noEmit`, the build and `npx @talvy/cli audit`, then the leak and approval checks in the security checklist. Neither the compiler nor the audit runs a query, so they can't prove the scoping. Test with more than 20 rows and with rows of a second tenant, because the limits and the leaks don't show in a small demo database.

In an app without Talvy, `npx @talvy/cli init` drafts steps 3 and 5 from the schema. It writes entities with their scopes and the runtime. It installs this skill in `.agents/skills/talvy` unless you pass `--no-skill`. In Next.js, Hono and Express (`--framework next|hono|express`, auto-detected from dependencies) you also get the context, the RPC route, the MCP route with its approval page and the manifest; Next.js also gets a starter card and a TalvyBrowser component for compact WebMCP and window.talvy. Mount it in the layout. All three servers expose /llms.txt and /.well-known/mcp/server-card.json, and Hono or Express exports `talvyRoutes` to mount on your app. `--memory` keeps the sessions in memory, and `--source` starts from an entity on sample rows, for an app without tables. Files that exist stay as they are. To move from memory to the database, preview `init --database --dry-run`, create the tables and merge the store change into your existing runtime. Four things are left to you:

- **Who is calling.** In Next.js, Hono and Express, `getTalvyContext` returns `null` until you read the browser session. `getMcpContext` needs a verified agent token (never browser cookies) before the app goes online.
- **What is exposed.** It hides columns by their names and makes an entity of every table with a key, except sensitive and internal records such as users, accounts, customers, payments, fulfillment and audit logs. Read each `expose`, and delete the entities and routes the user didn't ask for.
- **Who can read it.** It finds owners by names such as `orgId` and `userId`, and through required foreign keys. A table without an inferred owner gets a scope that returns no rows. Replace it with the app policy before use. The output names those tables.
- **What can change.** It writes no actions.

## Packages

Every integration needs `@talvy/core`, `zod` 4.5 or later and, for a database, `@talvy/drizzle` or `@talvy/prisma`. Zod 3 schemas are rejected, including through its `zod/v4` subpath. In an app on Zod 3, install Zod 4 and change the app's own imports from `zod` to `zod/v3`, which keeps the old API. If `tsc` then runs out of memory, `npm ls zod` names the dependency that still brings Zod 3, so upgrade that one.

| Channel | Packages |
| --- | --- |
| Next.js routes and manifest | `@talvy/next` |
| Routes and manifest on any other server | `@talvy/core/http`, part of `@talvy/core` |
| AI SDK chat | `@talvy/ai-sdk`, `@talvy/react`, `ai`, `@ai-sdk/react` |
| MCP | `@talvy/mcp`, `@modelcontextprotocol/sdk` |
| Web components, WebMCP | `@talvy/client` |
| Benchmarks | `@talvy/benchmark` (dev) |

`talvy` installs all runtime packages at once (everything above except `@talvy/benchmark`), under paths such as `talvy/drizzle/pg` and `talvy/next`.

All `@talvy/*` packages share one version. Update them together. The server and the browser check each other's messages strictly, so a mix of versions can fail.

## The core

These three files are the same for every channel. The snippets in this skill assume the app exports `db` from `@/db`, tables from `@/db/schema`, and `getSession(headers)` from `@/lib/auth`. Use the project's own names.

**Context.** Build it on the server from the verified session. Return `null` when anything is missing, which becomes a 401.

```ts
// src/talvy/context.ts
import type { TalvyContext } from "@talvy/core";
import { getSession } from "@/lib/auth";

export async function getTalvyContext(req: { headers: Headers }): Promise<TalvyContext | null> {
  const session = await getSession(req.headers);
  if (!session?.orgId) return null;
  return {
    tenantId: session.orgId,
    userId: session.user.id,
    sessionId: session.id,
    roles: [session.user.role],
  };
}
```

Map whatever the app calls a tenant (organization, workspace, team) to `tenantId`. In an app without tenants, use a constant and scope by `ctx.userId`.

`sessionId` must stay the same across requests. Refs, chat history and pending approvals are stored under tenant + user + session, so a random id per request breaks all three.

**Entities.** This is the Postgres adapter; `references/databases.md` has the others.

```ts
// src/talvy/entities.ts
import { defineAction } from "@talvy/core";
import { createDrizzlePgEntity } from "@talvy/drizzle/pg";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { products, reviews, suppliers } from "@/db/schema";

// timestamp() columns arrive as Date, and entities can only expose JSON scalars.
// references/databases.md shows how to filter them by day.
const isoDate = z.preprocess((v) => (v instanceof Date ? v.toISOString() : v), z.string());

export const productsEntity = createDrizzlePgEntity({
  name: "products",
  description: "Catalog products with their supplier",
  db,
  table: products,
  // Talvy reads the other types from the table and its relations. Declare only what it can't, such as a Date.
  schema: z.object({ createdAt: isoDate }),
  expose: ["id", "name", "status", "priceCents", "createdAt"],
  scope: (ctx, table) => eq(table.orgId, ctx.tenantId),
  filters: {
    name: ["contains"],
    status: ["eq"],
    priceCents: ["gte", "lte"],
    "supplier.name": ["contains"],
  },
  defaultOrderBy: { field: "createdAt", direction: "desc" },
  relations: {
    // One supplier per product: joined into every row.
    supplier: {
      table: suppliers,
      localKey: "supplierId",
      targetKey: "id",
      expose: ["id", "name"],
      scope: (ctx, table) => eq(table.orgId, ctx.tenantId),
    },
    // Many reviews per product: lazy by default, loaded inline via include:["reviews"] or by ref expand.
    // Lists longer than maxItemsPerParent (default 10, maximum 100) are cut without a warning.
    reviews: {
      table: reviews,
      localKey: "id",
      targetKey: "productId",
      cardinality: "many",
      maxItemsPerParent: 50,
      expose: ["id", "rating", "body"],
      scope: (ctx, table) => eq(table.orgId, ctx.tenantId),
    },
  },
  actions: {
    setPrice: defineAction({
      risk: "reversible",
      description: "Set the price. priceCents is an integer from 1 to 1000000",
      params: { priceCents: z.number().int().min(1).max(1_000_000) },
      authorize: ({ ctx }) => ctx.roles.includes("admin"),
      execute: async ({ ctx, ids, params, tx }) => {
        await tx
          .update(products)
          .set({ priceCents: params.priceCents })
          .where(and(eq(products.orgId, ctx.tenantId), inArray(products.id, ids.map(Number))));
      },
    }),
    archive: defineAction({
      risk: "irreversible",
      description: "Archive products and remove them from the storefront. reason is free text",
      params: { reason: z.string().min(3) },
      authorize: ({ ctx }) => ctx.roles.includes("admin"),
      // Tells cards and the model which rows it applies to. Only `guard` enforces it.
      available: ({ row }) => row["status"] === "active",
      guard: ({ rows }) =>
        rows.every((row) => row["status"] === "active")
          ? { ok: true }
          : { ok: false, reason: "Only active products can be archived." },
      summarize: ({ rows, params }) =>
        `Archive ${rows.map((row) => String(row["name"])).join(", ")}. Reason: ${params.reason}`,
      execute: async ({ ctx, ids, tx }) => {
        const archived = await tx
          .update(products)
          .set({ status: "archived" })
          .where(and(eq(products.orgId, ctx.tenantId), inArray(products.id, ids.map(Number))))
          .returning({ id: products.id });
        return { archived: archived.length };
      },
    }),
  },
});
```

**Runtime.** Create it once per process, not once per request. Avoid naming it `runtime`: that clashes with Next.js's `export const runtime`.

```ts
// src/talvy/runtime.ts
import { createTalvyRuntime } from "@talvy/core";
import { createDrizzlePgSessionStore } from "@talvy/drizzle/pg";
import { db } from "@/db";
import { productsEntity } from "./entities";

export const talvyRuntime = createTalvyRuntime({
  entities: [productsEntity],
  store: createDrizzlePgSessionStore(db),
  // toolMode defaults to "compact" (talvy_query + talvy_act, plus talvy_describe over describeThreshold).
  // Pass toolMode: "entity" for per-entity {entity}_select and {entity}_act tools.
});
```

An agent now gets `talvy_query` (single query, SQL-pushed `fields` projection, inline lazy `include`, and `batch` multi-queries) and `talvy_act` (safe 1-call `where` + `expect: "unique"`, or `ids` / short session `ref` like `r1`). When an app registers more entities than `describeThreshold`, 12 by default, `talvy_describe` is added so that tool definitions stay small.

## What the runtime does

Use `npx @talvy/cli call talvy_query '{"entity":"products","limit":1}' --url https://app.example.com/api/mcp` to test a trusted endpoint. Set `TALVY_TOKEN` for bearer auth or `TALVY_COOKIE` for a cookie. Use `npx @talvy/cli audit --format markdown` in CI.

| | |
| --- | --- |
| Select | Applies `scope`, then returns up to `limit` rows (20 by default, never more than `maxRows`) in compact columnar `{ cols, rows }` format. Pass `fields` to push column projection into SQL and skip unrequested joins. Pass `include` for lazy relations in the same call, or `batch` for multiple queries in one call. |
| `computed` | Declares derived read fields (such as `priceUsd` from `priceCents`) with optional `mapFilter` SQL pushdown for `where`, `orderBy`, and `aggregate`. |
| `groupBy` | Group all matching rows before paging. Use `groupBy: ["status"], aggregate: "sum_priceCents", orderBy: "sum_priceCents:desc"`. Each group has a count and no actionable IDs. Omit `fields` and `include`. |
| `where` | Use listed, filterable paths. `{ supplier: { name: "Acme" } }` and `{ "supplier.name": "Acme" }` use the same checks, including on `manyToMany` relations. Range operators (`gt`, `gte`, `lt`, `lte`) work on numbers and strings such as ISO dates. Keep numeric IDs distinct from business references. |
| `offset` | Skips up to 10,000 rows. The result has `totalCount`, the number of rows that match, and `hasMore` when another page exists. Tools tell the model to page while `hasMore` is true. |
| `available` | Runs for every row on unprojected reads. A row that some action doesn't apply to gets `_actions`, a list of those that do. It leaves out actions that `authorize` refuses too, if they need no `params`. |
| `orderBy` | Sorting upwards puts empty values first in SQLite and MySQL, last in Postgres. Equal values are sorted by id. |
| `contains` | Ignores case and treats `%` and `_` as plain text. With Prisma, case depends on the database. |
| Expand | Checks the parents against `scope` first. One foreign id fails the call with `NOT_FOUND`. Children come sorted by id, so with serial ids `maxItemsPerParent` cuts the newest. |
| Any action | Targets by `where` + `expect: "unique"` (re-checked inside the transaction; 0 or >1 matches abort with zero writes and return compact candidates), `ids`, or short `ref` (`r1`). Loads rows under `scope`, then calls `authorize`, then `guard`. One id out of scope fails the whole call with `NOT_FOUND`. |
| Reversible action | Repeats scope, uniqueness (for `where`), `authorize`, and `guard` inside a transaction and runs `execute` there. An error in `execute` rolls it back. With `execution: "external"`, and in standalone actions, there is no transaction and nothing rolls back. A `TalvyError` there means that nothing happened, and any other error returns `outcome_unknown`. Over several rows a `TalvyError` does too, unless the action has `allOrNothing: true`. |
| Irreversible action | Stores a confirmation and returns `awaiting_human_confirmation`, also when a person clicked it on a card. |
| Confirming | Works once, within 5 minutes (`confirmationTtlMs`), for the same tenant, user and session. Checks first that the rows haven't changed, then `authorize` and `guard` again. An MCP client reads what came of it with `talvy_check`, and your own code with `runtime.checkApproval(ctx, confirmationId)`. |
| Refusing | The same signed-in person can call `runtime.cancelConfirmation(ctx, id, reason)`. The reason is optional. `talvy_check` then returns `refused`. Use `approvalUrl` for human review. RPC and MCP clients cannot approve. |
| Cleanup | Run `runtime.store.pruneExpired({ olderThanMs: 86_400_000 })` in a maintenance job for a one-day grace period. This also removes idle sessions and their history. |
| `ref` from a select | Short session-scoped handle (`r1`, `r2`, ...) that lasts 15 minutes (`refTtlMs`) in the same session. Any action on that entity makes its refs stale. |
| MCP UI cards | Attached in `CallToolResult._meta.talvyCard` (never in `structuredContent` or `content`) and omitted in auto mode when known client capabilities lack MCP Apps support. When capabilities are unknown, auto mode includes the card. |

## Rules that keep data safe

- **`expose` is an allowlist on every entity and every relation.** The adapter can select unexposed source columns for computed fields. Review their `from` lists and what the computation returns. Leave out credentials, contact details, internal costs and margins, internal notes and the scope column itself.
- **Every tenant or user table needs a `scope`.** Without one, everyone's rows come back. Take the value from `ctx.tenantId` or `ctx.userId`, which `getTalvyContext` guarantees.
- **A `scope` has to return a condition for every caller.** It can be async and ask a permission service. On `undefined`, `null`, Prisma's `{ orgId: undefined }`, an error or a rejected promise, Talvy answers `FORBIDDEN` before it reads anything. For a role that may read every row, return `` sql`1 = 1` `` with Drizzle or `{}` with Prisma.
- **Relations don't inherit the parent's scope.** Give each one its own, using the `table` argument rather than the imported table, because joins are aliased.
- **Repeat the tenant condition inside `execute`.** `tx` is the raw ORM transaction. Nothing scopes it for you.
- **Mark an action `irreversible` when a person couldn't undo it from the UI:** deleting, paying, refunding, sending something to a third party. Talvy then stages it, and a human has to approve. If you're unsure, choose `irreversible`.
- **Write `summarize` with real names and amounts.** It is the only text the person reads before approving.

## What catches people out

- **A select is one page of 20 rows.** Check `card.hasMore` before you treat the rows as the whole list. In a card, `patchQuery({ offset: (card.offset ?? 0) + card.count })` loads the next page, and changing a filter goes back to the first.
- **`_actions` is a hint.** Read it with `isActionAvailable(row, "archive")` from `@talvy/client` to disable a button. Put the same rule in `guard`, which decides when the action runs. `available` runs for every row of every read, so don't query the database there.
- **Use `maxResponseTokens` to cap large outputs.** Columnar `{ cols, rows }` sends up to `limit` rows without repeating JSON keys, and progressively clips strings and trims rows if a response exceeds `optimization.maxResponseTokens`.
- **Choose the right total.** Without `groupBy`, aggregates cover one page. For totals by category, group on the category and check `hasMore` for more groups. See [Totals](references/databases.md#totals).
- **`filters` replaces the defaults.** Without it, every field gets every operator, including `contains` on Postgres enum, uuid and timestamp columns, where the SQL fails with a 500. List the filters you want.
- **Cards keep the old rows after an action** unless the RPC route has `afterActionCard`. The approval worked, but the row still says "active", so people think it failed. If you are fixing an approval flow that lacks it, add it.
- **An action resets the card's filters.** While an irreversible one waits for approval, the card also shows only the affected rows.
- **`rows` in action callbacks only hold exposed fields and eager relations.** To use a private column, read it through `tx` inside `execute`.
- **Every action needs `params`,** even an empty `params: {}`. Models see the names, types, enums and number ranges of the parameters. Write limits as `z.enum([...])` and `.min(1).max(1000)`, because that is the only place where models read them.
- **Describe entities and actions.** The compact catalog includes descriptions by default. Fields marked `output only` cannot appear in `where`. Only pass the listed relation names in `include`.
- **Changing an exposed field between staging and approval cancels the approval** with `CONFIRMATION_INVALID`. Don't expose values that change on every read, such as `lastViewedAt`.
- **Check for `committed: true`.** A `TalvyPostCommitError` means the write succeeded but the session store failed. Keep the receipt ID and check the record. Never retry that write automatically.
