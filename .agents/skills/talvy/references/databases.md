# Databases: session tables, column types and adapters

- [Session tables](#session-tables)
- [Column types](#column-types)
- [Row level security](#row-level-security)
- [Relations](#relations)
- [Totals](#totals)
- [SQLite and libSQL](#sqlite-and-libsql)
- [MySQL](#mysql)
- [Prisma](#prisma)
- [Other data sources](#other-data-sources)

## Session tables

Talvy keeps refs, chat history, clicks, selections and pending approvals in six `talvy_*` tables in the app's database. Without them, the first query fails with a missing table error.

Only `createMemorySessionStore()` from `@talvy/core` needs no tables. Use it in tests and to try Talvy out. It keeps everything in one process, so a restart, a second server or a serverless host loses refs and pending approvals. In Next.js, keep it on `globalThis` as `npx @talvy/cli init --memory` does, because the page and the routes load the runtime separately.

### Drizzle

If the project uses `drizzle-kit`, export Talvy's tables from the schema file it reads. Then create and run a migration as usual, with `npx drizzle-kit generate` and `npx drizzle-kit migrate`.

```ts
// src/db/talvy-schema.ts
export {
  talvyPgConfirmations,
  talvyPgLedgerEntries,
  talvyPgRefs,
  talvyPgSessions,
  talvyPgUiEvents,
  talvyPgUiState,
} from "@talvy/drizzle/pg";
```

Add the file to `schema` in `drizzle.config.ts`, or re-export it from the existing schema file. SQLite has the same names without `Pg` in `@talvy/drizzle`, and MySQL has them with `Mysql` in `@talvy/drizzle/mysql`.

- **Without this, `drizzle-kit push` drops the tables**, because they aren't in the app's schema.
- On Postgres, prefer `generate` and `migrate`. `drizzle-kit push` 0.31 drops and creates every composite primary key again on each run, in any table.

If the project migrates from its own script, call this instead. It is safe to repeat.

```ts
// scripts/migrate.mts
import { ensureTalvyPgSessionStoreSchema } from "@talvy/drizzle/pg";
import { db } from "@/db";

await ensureTalvyPgSessionStoreSchema(db);
process.exit(0); // An open database pool keeps the script running.
```

| Database | Function | Argument | The same as SQL statements |
| --- | --- | --- | --- |
| Postgres | `ensureTalvyPgSessionStoreSchema` from `@talvy/drizzle/pg` | the Drizzle `db` | `TALVY_PG_SESSION_STORE_DDL` |
| SQLite, libSQL | `ensureTalvySessionStoreSchema` from `@talvy/drizzle` | the libSQL client, not `db` | `TALVY_SESSION_STORE_DDL` |
| MySQL | `ensureTalvyMysqlSessionStoreSchema` from `@talvy/drizzle/mysql` | the Drizzle `db` | `TALVY_MYSQL_SESSION_STORE_DDL` |

### What stays in them

These tables hold data of your users: rows that agents read in `talvy_ledger_entries`, and the summary that a person approved in `talvy_confirmations`. Talvy does not run background jobs on its own, so call `talvyRuntime.store.pruneExpired({ olderThanMs })` once a day from the app's own scheduled job.

```ts
// scripts/prune-talvy.mts
import { talvyRuntime } from "@/talvy/runtime";

// Keep one day of grace after expiry before removing old confirmations, refs and idle sessions.
await talvyRuntime.store.pruneExpired({ olderThanMs: 86_400_000 });
process.exit(0);
```

`pruneExpired` works across every store (memory, Drizzle SQLite/Postgres/MySQL and Prisma). It removes expired confirmations, removes expired refs while keeping one scrubbed marker per session so old ref names are never reused for other rows, and deletes idle sessions with their ledger entries, UI events and UI state.

After a confirmation is pruned, `talvy_check` no longer finds it. When a person deletes their account, also delete their rows by `user_id` from all six tables, because `pruneExpired` only removes expired and idle data.

### Prisma

Append the models to `schema.prisma`, then migrate and regenerate the client. On MySQL, use `TALVY_PRISMA_MYSQL_SESSION_SCHEMA`.

```bash
node --input-type=module -e 'import { TALVY_PRISMA_SESSION_SCHEMA as models } from "@talvy/prisma"; console.log("\n" + models)' >> prisma/schema.prisma
npx prisma migrate dev --name talvy_session
npx prisma generate
```

If the `datasource` lists several `schemas`, every model needs one. Add `@@schema("public")` to each Talvy model.

## Column types

With Drizzle, leave `schema` out, or declare in it only some fields. Talvy reads the rest from the table and its relations, for the names in `expose` and nothing else. It handles text, enums, `uuid`, whole and decimal numbers and booleans, and makes nullable columns `.nullable()`. For any other column, such as a timestamp or a Postgres `numeric`, the entity fails at startup with `cannot infer a schema for column`. Declare those from this table. Prisma entities always need the whole `schema`.

An exposed field must be a string, number, integer, boolean or enum once parsed, and the Zod schema must accept what the driver returns. A mismatch fails at read time, not at compile time, with `INTERNAL_ERROR: Row failed exposed schema validation`. The server log names the field.

| Column | Driver returns | Zod field | Filters that work |
| --- | --- | --- | --- |
| Drizzle `timestamp()`, `date({ mode: "date" })`, SQLite `integer({ mode: "timestamp" })` | `Date` | `isoDate` (below) | ISO bounds or `Date`, see [Filter by date](#filter-by-date) |
| Drizzle `timestamp({ mode: "string" })`, `date()` | `string` | `z.string()` | `eq`, `gt`, `gte`, `lt`, `lte` |
| Prisma `DateTime` | `Date` | `isoDate` | Equality and ranges with full ISO timestamps |
| Postgres and MySQL `numeric`, `decimal` | `string` | `z.coerce.number()` | `eq`, `gte`, `lte` |
| Prisma `Decimal`, `BigInt` | object, `bigint` | `z.coerce.number()` | `eq`, `gte`, `lte` |
| Postgres enum, Prisma enum | `string` | `z.enum([...])` | `eq` |
| Postgres `uuid` | `string` | `z.guid()` | `eq` |
| JSON, arrays, bytes | object | can't be exposed | none |

```ts
// src/talvy/fields.ts
import { z } from "zod";

export const isoDate = z.preprocess((v) => (v instanceof Date ? v.toISOString() : v), z.string());
```

- `z.date()` is rejected with `INVALID_ENTITY`. `z.coerce.string()` compiles but returns a string in the server's local time zone.
- Add `.nullable()` for nullable columns: `isoDate.nullable()`.
- To expose something from a JSON column, add a generated scalar column or a view.

### Filter by date

Use `where: { createdAt: { gte: "2026-12-01T00:00:00Z", lt: "2027-01-01T00:00:00Z" } }` for a UTC month. If you declare `filters`, allow both operators. Drizzle binds dates to native date columns. Text columns compare strings in database order, so store every timestamp with the same precision and time zone.

If people work in whole UTC days, a computed numeric day can translate inclusive date bounds to the underlying timestamp.

```ts
// src/talvy/day.ts
import { TalvyError } from "@talvy/core";
import { z } from "zod";

/** The UTC day of a timestamp as a number, such as 20261224. */
export const dayOf = (column: string) => ({
  schema: z.number().int(),
  from: [column],
  compute: (row: Readonly<Record<string, unknown>>) =>
    Number((row[column] as Date).toISOString().slice(0, 10).replaceAll("-", "")),
  mapFilter: {
    column,
    toSourceValue: (value: unknown, operator: string) => {
      const day = String(value).replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
      const date = new Date(`${day}T${operator === "lte" ? "23:59:59.999" : "00:00:00.000"}Z`);
      if (Number.isNaN(date.getTime())) throw new TalvyError("INVALID_INPUT", "Write days as 20261224");
      return date;
    },
  },
});
```

```ts
// in the entity
  computed: { createdDay: dayOf("createdAt") },
  filters: { createdDay: ["gte", "lte"] },
```

Leave `eq` out, because one day is a range. Computed fields don't go in `expose`. For a nullable column, return `null` from `compute` and add `.nullable()` to the schema.


## Row level security

Talvy doesn't set the variables that policies of Postgres read, such as `app.current_user_id`. If the app's role is subject to policies, reads come back empty, or with only the rows that a policy lets everyone read. In development it often works, because the owner of a table skips its policies.

Give Talvy its own Drizzle or Prisma client, with a role that skips the policies, and let `scope` decide. Every entity and relation needs one then, because no policy stands behind it. Repeat the condition of the policies there, except the ones for rows that are public.

## Relations

A direct relation needs an entry in `relations` and, if you declare the whole `schema`, a key with the same name in it.

| | One | Many |
| --- | --- | --- |
| Zod | `z.object({...}).nullable()` | `z.array(z.object({...}))` |
| Config | `localKey`, `targetKey` (default `"id"`) | `cardinality: "many"`, `localKey`, `targetKey` (required) |
| Loaded | Joined into every row, or on demand with `lazy: true` | On demand only, with `include` in `talvy_query` or `client.expand` |
| Size limit | | `maxItemsPerParent`, default 10, maximum 100 |

- **Child tables without a tenant column** (invoice lines, order items) need no `scope` as a relation of the record that owns them, because `expand` only accepts parents the user can see. Say so in a comment. As a relation of anything else, such as the order lines of a product, and as an entity of their own, they need one: `exists(db.select(...).from(invoices).where(and(eq(invoices.id, table.invoiceId), eq(invoices.orgId, ctx.tenantId))))` in Drizzle, `{ invoice: { orgId: ctx.tenantId } }` in Prisma.
- **Keep `.nullable()` on a scoped relation even if its foreign key is required.** The scope hides a record that belongs to another tenant. Without `.nullable()`, one such row makes the whole query fail with a 500. Handle the `null` in `summarize` and in views. Use `join: "inner"` only to drop those rows on purpose.
- Expanding loads all matching children and trims them in memory. Avoid it for parents with thousands of children; make the child its own entity.
- Filters and sorts use the dotted path in config (`"supplier.name"`) and underscores in queries (`supplier_name_contains`). `orderBy` keeps the dot: `"supplier.name:asc"`.

### Many to many

Point `target` at a compiled entity. It supplies the schema, scope, read guard and filter permissions. Use the same database or Prisma client. The relation can expose fewer target columns. Leave join fields out of `expose`.

```ts
relations: {
  tags: {
    kind: "manyToMany", target: tags, through: documentTags,
    sourceKey: "documentId", targetKey: "tagId",
    scope: (ctx, link) => eq(link.tenantId, ctx.tenantId),
    expose: ["name"], maxItemsPerParent: 5,
  },
},
```

In Drizzle both keys name join columns. For an implicit Prisma list use `tags: { kind: "manyToMany", target: tags }`. For an explicit model add `through: { relation: "documentTags", target: "tag", scope: ctx => ({ tenantId: ctx.tenantId }) }`.

Use `where: { tags: { name: "urgent" } }` or `where: { "tags.name": "urgent" }`. If the parent sets `filters`, allow the dotted path there too. One visible tag must match every condition. Add `include: ["tags"]` to load visible tags up to the per-parent cap. Omit it for grouped queries.

## Totals

Group before paging with `groupBy: ["status"], aggregate: "sum_priceCents", orderBy: "sum_priceCents:desc"`. For a count alone, omit `aggregate` and order by `count:desc`. Use one to five distinct exposed keys. Computed keys are unsupported. Prisma requires base columns for keys and aggregate targets. A computed metric needs a SQL mapping and `fromAggregate`.

Without grouping, `sum_`, `avg_`, `min_`, `max_` and `total` cover only the returned page. `totalCount` counts all matches.

Use a view when a total needs a custom calculation or its own entity.

```sql
create view product_totals as
select org_id, status, count(*)::int as products, sum(price_cents)::int as value_cents
from products group by org_id, status;
```

```ts
// src/talvy/product-totals.ts
import { createDrizzlePgEntity } from "@talvy/drizzle/pg";
import { eq } from "drizzle-orm";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "@/db";

// Talvy rejects pgView, so describe the view as a table. Keep it out of the file drizzle-kit reads.
const productTotals = pgTable("product_totals", {
  orgId: text("org_id").notNull(),
  status: text("status").notNull(),
  products: integer("products").notNull(),
  valueCents: integer("value_cents").notNull(),
});

export const productTotalsEntity = createDrizzlePgEntity({
  name: "productTotals",
  description: "Number of products and their total value, one row per status. Use this for totals",
  key: "status",
  db,
  table: productTotals,
  schema: z.object({ status: z.string(), products: z.number().int(), valueCents: z.number().int() }),
  expose: ["status", "products", "valueCents"],
  scope: (ctx, table) => eq(table.orgId, ctx.tenantId),
});
```

Mention page limits in the entity description when people might mistake a page total for a global total.

## SQLite and libSQL

Use `@libsql/client`. With `better-sqlite3`, reads work but every action fails with `Transaction function cannot return a promise`, because its transactions are synchronous. If the app can't change its driver, keep the session store on it, with `createDrizzleSessionStore(db as unknown as DrizzleSqliteDb)`, and give every action `execution: "external"`, which runs outside a transaction. Such an action calls the app's own function for the change.

```ts
// src/talvy/sqlite.ts
import { createClient } from "@libsql/client";
import { createTalvyRuntime } from "@talvy/core";
import {
  createDrizzleSessionStore,
  drizzleEntity,
  ensureTalvySessionStoreSchema,
} from "@talvy/drizzle";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { z } from "zod";
import { notes } from "@/db/sqlite-schema";

const client = createClient({ url: process.env["DATABASE_URL"] ?? "file:./app.db" });
const db = drizzle(client);

const notesEntity = drizzleEntity({
  name: "notes",
  db,
  table: notes,
  schema: z.object({ id: z.number().int(), title: z.string() }),
  expose: ["id", "title"],
  scope: (ctx, table) => eq(table.userId, ctx.userId),
});

export const notesRuntime = createTalvyRuntime({
  entities: [notesEntity],
  store: createDrizzleSessionStore(db),
});

// Call this from the migration script or once at server start.
export const migrateTalvy = () => ensureTalvySessionStoreSchema(client);
```

## MySQL

Same shape as Postgres, from `@talvy/drizzle/mysql`: `createDrizzleMysqlEntity`, `createDrizzleMysqlSessionStore`, `ensureTalvyMysqlSessionStoreSchema`. MySQL has no `.returning()`. To report a count from an action, return `ids.length`: Talvy has already checked that every id exists and is in scope.

Tables created before 0.6.1 need an update: change `ids_json`, `query_json`, `payload_json`, `summary_json`, `params_json`, `summary`, `value_json` and `milestone_json` to `MEDIUMTEXT`, and `tenant_id`, `user_id`, `session_id` and `ref_id` to `CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`. Prisma can't state a collation, so add that part by hand to the migration.

## Prisma

Talvy works with Prisma 6 and 7. **Prisma 8 has a different client and doesn't work yet.** It is what a plain `npm install prisma` installs, so pin the version in a new project: `prisma@7` and `@prisma/client@7`.

```ts
// src/talvy/invoices.ts
import { createTalvyRuntime } from "@talvy/core";
import {
  createPrismaEntity,
  createPrismaSessionStore,
  definePrismaAction,
} from "@talvy/prisma";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isoDate } from "./fields";

export const invoicesEntity = createPrismaEntity({
  name: "invoices",
  prisma,
  model: "invoice",
  schema: z.object({
    id: z.string(),
    number: z.string(),
    status: z.string(),
    total: z.coerce.number(),
    issuedAt: isoDate,
    customer: z.object({ id: z.string(), name: z.string() }).nullable(),
  }),
  expose: ["id", "number", "status", "total", "issuedAt"],
  scope: (ctx) => ({ orgId: ctx.tenantId }),
  filters: { number: ["eq", "contains"], status: ["eq"], total: ["gte", "lte"] },
  relations: {
    customer: {
      model: "customer",
      localKey: "customerId",
      expose: ["id", "name"],
      scope: (ctx) => ({ orgId: ctx.tenantId }),
    },
  },
  actions: {
    // definePrismaAction gives tx the type of your client. With defineAction it would be unknown.
    void: definePrismaAction(prisma, {
      risk: "irreversible",
      description: "Void open invoices. reason is free text",
      params: { reason: z.string().min(3) },
      authorize: ({ ctx }) => ctx.roles.includes("admin"),
      summarize: ({ rows, params }) =>
        `Void ${rows.map((row) => `${String(row["number"])} (${String(row["total"])})`).join(", ")}. Reason: ${params.reason}`,
      execute: async ({ ctx, ids, tx }) => {
        const result = await tx.invoice.updateMany({
          where: { id: { in: ids.map(String) }, orgId: ctx.tenantId },
          data: { status: "void" },
        });
        return { voided: result.count };
      },
    }),
  },
});

export const invoicesRuntime = createTalvyRuntime({
  entities: [invoicesEntity],
  store: createPrismaSessionStore(prisma),
});
```

- **Prisma ignores `undefined` in `where`.** Talvy denies a `scope` that contains it, but nothing checks the `where` you write in `execute`. There, `{ orgId: undefined }` would update every tenant's rows. That is why the context must never contain an empty `tenantId`.
- Filters on computed fields and lazy relations read rows into memory. Over 10,000 rows Talvy refuses the query.
- `execute` must write the row that `guard` checked. Otherwise two parallel calls can both pass the guard.
- `model` is the client property (`prisma.invoiceLine` is `"invoiceLine"`).
- `contains` is case-sensitive on Postgres unless you set `containsMode: "insensitive"`. Leave it unset on SQLite and MySQL, which reject the option.
- An eager relation without a `scope` must be named exactly like the Prisma relation field.
- `createPrismaEntity` rejects the type of any client made with `$extends`, although it works at runtime. Pass `extendedClient as unknown as PrismaClient`.

## Other data sources

For rows that come from an API or a service, use `createSourceEntity`, as in [services.md](services.md). `defineEntity` from `@talvy/core` accepts a custom `adapter` with `select`, `loadByIds`, `transaction` and `expand`, when you want to build SQL yourself. Either way your code applies the scope. Use the ORM adapters whenever they fit your database.
