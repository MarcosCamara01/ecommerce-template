# Talvy 0.8.1 in the store

The public manifest at `/.well-known/talvy.json` and the guide at `/llms.txt` describe what the current caller can use, whether signed in with a Better Auth cookie or a Bearer token. Both responses are private and uncached, and an invalid Bearer header fails closed with 401. `GET /` advertises discovery via RFC 8288 `Link` headers and negotiates `Accept: text/markdown` directly to `/llms.txt`. `/.well-known/mcp/server-card.json` resolves the canonical origin dynamically on each request.

Human browsers (`navigator.webdriver !== true` without WebMCP) see the standard storefront with zero Talvy network requests or DOM changes. User browsers that expose W3C WebMCP (`document.modelContext`) register the compact 3-tool set (`talvy_query`, `talvy_act`, `talvy_check`) without altering the storefront DOM. Automated browsers (`navigator.webdriver === true`) without WebMCP receive the zero-input `window.talvy` text surface with a **Switch to standard UI** button (or `?talvy_ui=human` for visual E2E runs), while human-only form routes (`/approvals/*`, `/mcp-access`, and auth pages) always keep their standard forms (`api-only`).

| Caller | Access |
| --- | --- |
| Visitor | Active products and active variants through `window.talvy` or cookie-less `POST /api/talvy/query`. Each request has its own memory store. Use IDs or inline relations across requests. |
| Signed-in shopper | Also their cart (with inline `variant.productId` and `variant.color`), orders with line items, and checkout attempts. Only cart quantity and removal can change immediately. |
| Administrator | Also fulfillment jobs and catalog sync status. The same ownership filters still apply to shopping data. |

## MCP authentication

`POST /api/mcp` uses Streamable HTTP. It accepts one of two credentials.

| Credential | Who uses it | Checks |
| --- | --- | --- |
| Better Auth session cookie | The signed-in browser | The proxy requires the store's canonical Origin on every write that carries a cookie. |
| `Authorization: Bearer mcp_...` | A client outside the browser | The token's hash, its expiry, the login session's expiry, and the user's current role and ban. No Origin is needed. |

A signed-in user creates the token at `/mcp-access`. The page shows it once. To connect Claude Code, run:

```bash
claude mcp add --transport http store https://<store>/api/mcp --header "Authorization: Bearer <token>"
```

- `app_private.mcp_grants` stores only the SHA-256 hash of the token. Its primary key is the Better Auth session ID, so each login has at most one token and a new token replaces the old one.
- A token lasts up to seven days. It ends sooner when the login session expires or is deleted. Sign-out and password reset both delete the session, and the foreign key deletes the grant.
- An `Authorization` header decides alone. A missing scheme, a malformed value, or an unknown token gets a 401, even next to a valid cookie.
- A 401 carries `WWW-Authenticate: Bearer`, with `error="invalid_token"` when the request sent a credential. It has no `resource_metadata`, because the store runs no OAuth server. Clients that only support OAuth, such as ChatGPT, cannot connect yet.
- The RPC route at `/api/talvy` and the approval page read only the cookie for signed-in callers. A token gets a 401 from authenticated RPC routes and a 404 page from the approval page. Cookie-less `POST /api/talvy/query` and `expand` allow public catalog reads without an `Origin` header, while rejecting explicit cross-site origins and requiring `Origin` on every cookie-bearing request or write.

## Approvals

An administrator, or an agent with the administrator's token, can request a retry for a fulfillment job in `needs_attention`. The agent receives a link to `/approvals/<id>` and polls the outcome with `talvy_check`. The user must open that link in the browser session that issued the token and choose **Approve** or **Refuse**.

Only the server actions on that page can consume or cancel a request. No MCP tool does either, and RPC answers `confirm` with 403. The retry changes the job and writes the operator and reason in one transaction. An agent with full control of the signed-in browser can also press the button. Use a separate approval channel if that is outside the trust model.

## Session storage

Refs, history and pending approvals of signed-in callers live in six `app_private.talvy_*` tables, through `createDrizzlePgSessionStore`. They survive restarts and are shared by every instance.

- **Schema.** Talvy 0.8.1 exports its tables without a PostgreSQL schema and has no option to set one. `src/lib/db/drizzle/schema/talvy.ts` binds them to `app_private` and throws at startup if the binding stops working. Recheck that file on each Talvy or Drizzle upgrade.
- **Grants.** `app_runtime` can change refs and confirmations. It can only add, read and delete sessions, history and UI events, and only read and delete UI state. The store does not use Talvy's chat history (`runtime.ledger`) or its UI state route. Either one needs more UPDATE or INSERT grants first.
- **Retention.** `/api/cron/talvy-sessions` runs daily. It deletes expired tokens, refs and confirmations a day after they expire, and the history of idle sessions. `talvy_check` no longer finds a deleted confirmation.
- **Rollout.** Run `npm run db:migrate` before you deploy. Until migrations 0020 and 0021 run, signed-in Talvy calls and MCP fail. The storefront and visitor reads do not use these tables.

## Verification

Run `node --test src/talvy/access.test.mjs` with PostgreSQL server tools on PATH. The test uses `pg_config --bindir` when available. It starts a disposable cluster, applies the store migrations and signs in two test users through Better Auth. Every check then runs as `app_runtime`:

1. One process stages a retry with a Bearer token and exits. A second process reads the same ref and request from PostgreSQL.
2. Two simultaneous approvals produce one execution and one audit row.
3. Tokens respect row ownership and role. Forged, replaced, revoked, expired, banned and signed-out tokens get a 401.
4. The retention job empties aged rows, and `scripts/database/verify.ts` confirms the exact grants.

The anonymous test runs without PostgreSQL. Run `npm test` with Docker available to include the repository's separate migration tests.

## Adoption log

These gaps are still open in 0.8.1:

- The PostgreSQL session tables cannot be placed in a schema. See [Session storage](#session-storage).
- `createTalvyMcpHttpHandler` sends `WWW-Authenticate` only when it has a `resourceMetadataUrl`. The route adds the plain Bearer challenge itself.
- The discovery handler produces an unauthenticated stub for visitors. A catalog-only reader supplies public discovery.
- The browser API skips WebMCP hosts by default. Setting `skipWhenWebMcpSupported` to false enables both.
- The browser action result nests the ID under `result.confirmation.confirmationId`. MCP returns it under `structuredContent.confirmation.confirmationId`.
- The adapter needs scalar conversions for dates and decimal prices.

0.8.1 closed these 0.8.0 gaps:

- RPC `confirm` returns 403 by default, so the route no longer hides it.
- The audit follows the spread of the shopper entities in the admin runtime.
- The bundled skill matches the package version and binds MCP sessions to the login instead of a fixed ID.

The runtime role cannot update orders, so the irreversible action retries fulfillment. The first `init` run with 0.8.0 proposed 19 entities, including users, customer names and payment records. The store kept six.

## Static audit

`npx --yes @talvy/cli@0.8.1 audit --dir .` exits with 0. The baseline is the 0.8.0 audit before the integration.

| Check | Baseline | 0.8.1 with this integration |
| --- | ---: | ---: |
| Tables | 23 | 24 |
| Entities | 0 | 6 |
| API routes judged | 1/13 | 9/19 |
| Field allowlists | 14/23 | 8/8 |
| Owner filters | 0/18 | 6/6 |
| Lazy bounded relations | 0/23 | 2/2 |
| Row isolation | 0 | 100 |
| Context efficiency | 34 | 100 |
| Discovery and actions | 0 | 100 |
| Exposure hygiene and overall score | Not judged | Not judged |

The audit gives no overall score because it can judge only 9 of 19 routes. It cannot follow several repository calls or package handlers. It counts the store's own tables, not the six that Talvy exports.
