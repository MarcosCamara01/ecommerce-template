# Data, permissions and writes in other services

- [Reading from an API](#reading-from-an-api)
- [Permissions in another service](#permissions-in-another-service)
- [Writing to another service](#writing-to-another-service)
- [Actions of the app](#actions-of-the-app)

## Reading from an API

`createSourceEntity` makes an entity from functions of your own, over REST, tRPC, GraphQL or a domain service. `npx @talvy/cli init --source` writes a first one with sample rows.

```ts
// src/talvy/tickets.ts
import {
  createMemorySessionStore,
  createSourceEntity,
  createTalvyRuntime,
  defineAction,
  TalvyError,
  type TalvyContext,
} from "@talvy/core";
import { z } from "zod";
import { findTickets, patchTicket } from "@/lib/ticket-api";
import { sendReport } from "./actions";

const ticketsEntity = createSourceEntity({
  name: "tickets",
  description: "Support tickets",
  schema: z.object({ id: z.string(), subject: z.string(), status: z.enum(["open", "closed"]) }),
  expose: ["id", "subject", "status"],
  filters: { subject: ["contains"], status: ["eq"] },
  // Any value that your API understands. Declare it above `source`, so TypeScript knows its type there.
  scope: (ctx: TalvyContext) => ({ org: ctx.tenantId }),
  source: {
    // Every row that the caller may read. Talvy filters, sorts and pages them in memory.
    list: ({ scope }) => findTickets(scope),
  },
  actions: {
    close: defineAction({
      risk: "reversible",
      description: "Close one open ticket",
      params: {},
      authorize: ({ ctx }) => ctx.roles.includes("admin"),
      // This API takes one ticket per call, so it could close half of a list and refuse the rest.
      guard: ({ rows }) => (rows.length === 1 ? { ok: true } : { ok: false, reason: "Close one ticket at a time." }),
      execute: async ({ ctx, rows: [ticket], idempotencyKey }) => {
        const response = await patchTicket(ctx.tenantId, String(ticket?.["id"]), { status: "closed" }, idempotencyKey);
        if (response.status >= 400 && response.status < 500) throw new TalvyError("CONFLICT", "The API refused");
        if (!response.ok) throw new Error(`The API answered ${response.status}`);
      },
    }),
  },
});

export const ticketsRuntime = createTalvyRuntime({
  entities: [ticketsEntity],
  actions: { sendReport },
  store: createMemorySessionStore(), // Use one that keeps its data before the app goes online.
});
```

- **Your functions apply the scope.** Talvy passes it in and can't check that the API used it. Test with a second tenant.
- **Return plain values from `scope`,** such as `{ userId: ctx.userId }`, and build the query from them in the source. Talvy refuses a `scope` with `undefined` anywhere inside, and the conditions of Drizzle's `eq` and `and` have some. If you need one there, return a function that gives it: `return () => condition`.
- `expose` still cuts every row. A field that the API sends and `expose` doesn't list never leaves the server.
- For many rows, use `query` with `byIds` instead of `list`. `query({ scope, where, orderBy, limit, offset })` returns `{ rows, totalCount }` or `{ rows, hasMore }`, which says that the API applied all four. Talvy fails with `INVALID_ENTITY` when a row doesn't match an `eq` or range filter or the page is too long. It can't notice a wrong order or an ignored `contains`.
- Agents can sort by every exposed field. If the API can't do the order or a filter of a request, return a plain array with every match, and Talvy does the rest.
- `byIds({ scope, ids })` loads the rows of an action. Leave out the ones that the caller may not read.
- For text ranges, compare ISO values in a consistent time zone and format. To support `groupBy`, return a complete array. Talvy rejects a partial page because it cannot compute group totals from it.
- A relation of a source entity comes with every row, unless it says `lazy: true`. That is so for a list with `cardinality: "many"` too, which only the database adapters load on demand by default. Agents can `include` lazy relations only.
- Lazy relations need `expand({ scope, relation, parentIds })`, which returns an object from parent id to children.
- For `kind: "manyToMany"` on a source entity, point `target` at a compiled entity and supply `through: ({ ids, scope }) => ...` returning `{ sourceId, targetId }` links, plus an optional `scope: (ctx, link) => boolean` for join-link checks. Return a complete array from the parent source when filtering on a many-to-many relation, because Talvy cannot compute the matching count from a pre-paged response.
- The session store still needs a home. Use one from `@talvy/drizzle` or `@talvy/prisma` with a small database, or `createMemorySessionStore()` while you try it. See [databases.md](databases.md#session-tables).

## Permissions in another service

A `scope` can be async, in every kind of entity and in relations.

```ts
// src/talvy/visible-products.ts
import type { ScopeRequest, TalvyContext } from "@talvy/core";
import { and, eq, inArray } from "drizzle-orm";
import { products } from "@/db/schema";
import { lookupVisible } from "@/lib/permissions";

const listVisibleProducts = (ctx: TalvyContext): Promise<number[]> => lookupVisible(ctx.userId, "product");

export const visibleProducts = async (ctx: TalvyContext, table: typeof products, request: ScopeRequest) =>
  and(eq(table.orgId, ctx.tenantId), inArray(table.id, await request.once(listVisibleProducts)));
```

- One call to the runtime asks each scope once. `request.once` shares a lookup between the scopes of that call. Pass it a function declared outside of the scope, because an arrow function inside is a new question every time.
- An approval asks again, so a person who lost access can't approve.
- A failure denies the read with `FORBIDDEN` and prints the reason in the server log. Give the lookup a timeout.

## Writing to another service

`execution: "external"` runs `execute` without a transaction and without `tx`, because nothing can undo what another service did. Set it on every action of a Drizzle or Prisma entity that calls a service. Actions of `createSourceEntity` have it on their own, unless the source has `runInTransaction`.

- **Throw a `TalvyError` only when you know that nothing happened,** for example after a 4xx. After any other error, the result is `outcome_unknown`. Tell the person to check in that service before they try again.
- **Make one call per action.** Send all `ids` in it and set `allOrNothing: true` if the service changes all of them or none. Otherwise accept one row in `guard`. Without either, a `TalvyError` over several rows gives `outcome_unknown`, because the service may have changed some before it refused one.
- **Set a timeout,** such as `signal: AbortSignal.timeout(5_000)`, shorter than the limit of the host. Talvy has none.
- **Pass on `idempotencyKey`.** It is the `receiptId` of the result, and for an approved action `rcpt_` plus the id of the confirmation. Talvy never repeats a call. If you retry inside `execute`, the key stays the same. Another approval has another key.
- The rows can change between `guard` and the call. The service has to refuse what must never happen.
- The ledger entry is written after the service answered. If the process dies in between, there is none, although the service may have done it. The approval is used up.
- An action that also changes the app's own database writes there after the service answered. It has no `tx`, so import `db`.
- A `switch` over `result.status` needs a case for `outcome_unknown`.

## Actions of the app

An action that belongs to no row, such as sending a report, is standalone. It gets no `rows` or `ids`, and it is always external.

```ts
// src/talvy/actions.ts
import { defineStandaloneAction } from "@talvy/core";
import { z } from "zod";
import { emailReport } from "@/lib/ticket-api";

export const sendReport = defineStandaloneAction({
  risk: "irreversible",
  description: "Email the open tickets to somebody. to is an email address",
  params: { to: z.email() },
  authorize: ({ ctx }) => ctx.roles.includes("admin"),
  summarize: ({ params }) => `Email the open tickets to ${params.to}`,
  execute: ({ ctx, params, idempotencyKey }) => emailReport(ctx.tenantId, params.to, idempotencyKey),
});
```

Register it in `createTalvyRuntime({ actions: { sendReport } })`. Agents call it with `talvy_act` and no `entity`, and pages with `client.act({ action: "sendReport", params })`.
