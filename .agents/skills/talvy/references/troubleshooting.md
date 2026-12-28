# Troubleshooting

- [Find the real error](#find-the-real-error)
- [At startup](#at-startup)
- [When reading](#when-reading)
- [Actions and approvals](#actions-and-approvals)
- [HTTP, MCP and cards](#http-mcp-and-cards)
- [Error codes](#error-codes)

Fix the cause, not the symptom. Three shortcuts make an error go away by opening a hole: removing a `scope` to fix an empty result, changing `irreversible` to `reversible` to fix a failed approval, and allowing every origin to fix a 403.

## Find the real error

When something breaks on the server, the caller only gets a 500 without the cause. Talvy's handlers and tools print it, so read the server log first. It holds the SQL that failed, or the field that didn't fit the schema and what arrived instead.

To try an entity without a page or an agent, query it from a script:

```ts
// scripts/debug-talvy.mts
import { talvyRuntime } from "@/talvy/runtime";

const ctx = { tenantId: "org_a", userId: "alice", sessionId: "debug", roles: ["admin"] };
const { card } = await talvyRuntime.query(ctx, "products", {}, { recordUiEvent: false });
console.log(card.count, card.rows[0]);
process.exit(0);
```

Run it with `npx tsx scripts/debug-talvy.mts`.

## At startup

| Message | Cause and fix |
| --- | --- |
| `must be a scalar string, number, integer, or boolean` | `z.date()`, an array or an object is in `expose`. See the column types in [databases.md](databases.md#column-types) |
| `schema must be a ZodObject`, `must be a standard Zod schema`, or `exactOptional is not a function` | Zod is older than 4.5, or it is the `zod/v4` subpath of Zod 3. Install `zod@latest` |
| `primary key "id" must be listed in "expose"` | Expose it, or set `key` to the real primary key |
| `filter path ... is not an exposed field` | Filters only work on exposed fields and eager relations |
| `must specify an explicit "targetKey"` | A `cardinality: "many"` relation needs the child's foreign key |
| `cannot infer a schema for column` | Talvy can't read the type of that column from the table. Declare the field in `schema`. See [databases.md](databases.md#column-types) |
| `Prisma model delegate ... was not found` | `model` is the client property (`invoiceLine`, not `InvoiceLine`). Run `prisma generate` |
| `Cannot find module '@talvy/core' or its corresponding type declarations`, with the package installed | `"moduleResolution": "node"` doesn't read `exports`. Use `bundler`, `node16` or `nodenext`. If the app can't change it, add a `.d.ts` file with `declare module "@talvy/core" { export * from "@talvy/core/dist/index"; }`, and the same for each package that you import |
| `Cannot use import statement` or `Unexpected token 'export'` in Jest | `@talvy/*` are ES modules, and Jest skips `node_modules` when it transforms code. Let it transform them: `transformIgnorePatterns: ["/node_modules/(?!(\\.pnpm/)?@talvy)"]`. With `next/jest`, add them to `transpilePackages` in the Next.js config |
| `ERR_REQUIRE_ESM` from `drizzle-kit` | The schema file imports `@talvy/drizzle`, and Node is older than 22.12. Update Node |

## When reading

| Symptom | Cause and fix |
| --- | --- |
| 500, and the log says a `talvy_*` table doesn't exist | The session tables are missing, or `drizzle-kit push` dropped them. See [databases.md](databases.md#session-tables) |
| `Row failed exposed schema validation` | The Zod type isn't what the driver returns. The log names the field. Usually it is a timestamp, a decimal, or a null in a field that isn't `.nullable()` |
| `Invalid query filter` | A filter that isn't in `filters`, a `limit` above `maxRows`, or an `offset` above 10,000. The `hint` names the ones that exist |
| `Use distinct groupBy fields without fields or include` | Grouped queries take 1 to 5 distinct exposed keys and omit `fields`, `include` and `limitPerParent`. Order only by a group key, `count` or the requested aggregate |
| `FORBIDDEN: Row-level scope for ... returned undefined` | The `scope` has no condition for this caller. `hint` says what to return for a role that may read every row |
| `FORBIDDEN: Row-level scope for ... failed` | The `scope` threw, often because a permission service didn't answer. The server log has the reason |
| `INVALID_ENTITY: The source of entity ... returned` | A `query` of `createSourceEntity` returned a page that doesn't fit the request. See [services.md](services.md#reading-from-an-api) |
| Only the first 20 rows | That is one page. Raise `limit`, or pass `offset` while `hasMore` is true |
| 500 on a `contains` filter | `contains` on an enum, uuid or timestamp column. List `filters` without it |
| No rows | The tenant in the context doesn't match the data, or the database has [row level security](databases.md#row-level-security). Print `ctx`; don't remove the scope |
| Results truncated before `limit` | The response hit `optimization.maxResponseTokens`. Ask for fewer columns with `fields`, raise `maxResponseTokens`, or page with `offset` |
| Rows moved into `seenIds` | `optimization.deduplicate` is on and those rows were sent earlier in the same session. Turn it off for MCP |
| Children missing from an expanded record | The list is longer than `maxItemsPerParent`, 10 by default |
| Rows from other tenants | `scope` is missing on the entity or on a relation. `npx @talvy/cli audit` lists them |

## Actions and approvals

| Symptom | Cause and fix |
| --- | --- |
| `UNKNOWN_REF` right after a select | `sessionId` changes between requests. Make it stable. With the memory store, the server restarted or a second process answered |
| `STALE_REF` | The ref is older than 15 minutes, or a write changed that entity. Agents recover by selecting again, so no fix is needed |
| `NOT_FOUND: Record ...` | The id doesn't exist or belongs to someone else. This is the scope working |
| `NOT_FOUND: Confirmation ...` | Someone approves with a different tenant, user or `sessionId` than the one that staged it, or the memory store lost it in a restart. For MCP, use the approval page in [mcp-webmcp.md](mcp-webmcp.md#approving-actions-staged-over-mcp) |
| `CONFIRMATION_INVALID` | The record changed after staging, so the approval no longer matches. Stage it again. If it happens every time, an exposed field changes on each read |
| `CONFIRMATION_EXPIRED` | More than 5 minutes passed. Raise `confirmationTtlMs` in `createTalvyRuntime` |
| `CONFIRMATION_CONSUMED` | A double click or a retry. The approval was used once, which doesn't say that the action worked. `talvy_check` or `runtime.checkApproval` does |
| `Transaction function cannot return a promise` | `better-sqlite3`. Switch to `@libsql/client` |
| `guard_rejected` | Not an error. Show `reason` to the person |
| `refused` from `talvy_check` | The signed-in person refused the approval via `cancelConfirmation` or declined the MCP elicitation form. The action did not run |
| `TalvyPostCommitError` (`committed: true`) | The write committed, then session bookkeeping failed. Keep `error.receiptId`, check the record and never retry the write automatically |
| `outcome_unknown` | An action called another service, which failed without a clear answer, or refused some of several rows. `reason` says which. The log has the error. Look for the `receiptId` in that service, where it arrived as the idempotency key. See [services.md](services.md#writing-to-another-service) |

## HTTP, MCP and cards

| Symptom | Cause and fix |
| --- | --- |
| 403 `Cross-origin request rejected` | The page and the API have different origins, or a proxy ends TLS, so the server sees `http://` and the browser says `https://`. Add the exact public origin to `allowedOrigins`. In development, check that the proxy keeps the `Host` header |
| 404 `Unknown Talvy route` | The Next.js folder must be named exactly `[...talvy]`. Only `/state` and `/ui-state` answer to `GET`. Outside Next.js, the handler needs every path below its mount point, see [web-components.md](web-components.md#mounting-the-handler) |
| 401 from every call | `getContext` returned `null`. MCP clients don't send the browser's cookie and need their own context |
| 406 from the MCP route | The client must accept both `application/json` and `text/event-stream` |
| `supported: false` from `registerTalvyWebMcp` | The browser has no `document.modelContext`. Start it with `--enable-features=WebMCP`, or check the origin trial token. See [mcp-webmcp.md](mcp-webmcp.md#webmcp) |
| `Duplicate tool name`, and the page has no WebMCP tools | An effect registered again before the first registration ended. Pass `signal` and abort it in the cleanup, as in [mcp-webmcp.md](mcp-webmcp.md#webmcp) |
| Cards keep the old rows after an action | The response has no fresh card. Add `afterActionCard` as in [nextjs.md](nextjs.md#rpc-route) |
| After an action, a card shows only the affected rows or has lost its filters | An action replaces the card, including its query. See [nextjs.md](nextjs.md#card-views) |
| An irreversible action from a card seems to do nothing | The custom view doesn't render `card.pendingConfirmation` |
| No cards in the chat | The page renders only the text parts, or the cards are outside `TalvyProvider`. See [nextjs.md](nextjs.md#chat-ui) |
| An action button is missing or disabled, or the model says an action doesn't apply | The row's `_actions` leaves it out, because `available` returned false or threw, or `authorize` refused. Call both with that row in a script |
| "These" means nothing to the assistant | The message left before the selection was stored. Await `client.flushUiState()` first, and explain the key in the system prompt. See [nextjs.md](nextjs.md#selections-the-agent-can-see) |
| The assistant forgets earlier turns | `commitAssistantTurn` isn't called, `sessionId` changes, or the chat passed 20 turns or 12,000 tokens. See [nextjs.md](nextjs.md#chat-route) for the limits |
| The model says it did something it didn't | Show the result of `verifyAiSdkResult`, not the model's text |

## Error codes

Every error is a `TalvyError` with `code`, `message`, and sometimes `hint`. Check it with `isTalvyError(error)` and switch on `error.code`, never on the message.

| Code | HTTP | Client code should |
| --- | --- | --- |
| `INVALID_INPUT`, `INVALID_ENTITY` | 400 | Fix the request. Retrying won't help |
| `UNAUTHORIZED` | 401 | Ask the person to sign in |
| `FORBIDDEN` | 403 | Say they don't have permission |
| `NOT_FOUND` | 404 | Say the record doesn't exist, even if it belongs to someone else |
| `UNKNOWN_REF`, `STALE_REF` | 404, 409 | Query again and use the new `ref` or `ids` |
| `CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED` | 400, 410 | Reload the record and offer the action again |
| `CONFIRMATION_CONSUMED` | 409 | Say the request was already used, and reload to see the result |
| `CONFLICT` | 409 | Show the message. It comes from your own `execute`, or another change to the same row got in the way and nothing was done. Then try again |
| `INTERNAL_ERROR` | 500 | Show a generic message and check the server. If `error instanceof TalvyPostCommitError` or `"committed" in error && error.committed === true`, the write committed, so keep `receiptId` and never retry automatically |

To report a business error from `execute`, throw `new TalvyError("CONFLICT", "This invoice is already paid")`. The message reaches the model and the card. Any other error becomes a plain 500 and goes to the server log. The transaction rolls back either way.

Actions with `execution: "external"` and standalone actions have no transaction, so nothing rolls back. There, throw a `TalvyError` only when you know that nothing happened. Any other error returns `outcome_unknown` instead of a 500, and so does a `TalvyError` over several rows without `allOrNothing: true`. Tell the person to check the other service before trying again.
