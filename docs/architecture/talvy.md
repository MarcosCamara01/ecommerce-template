# Talvy 0.8.0 in the store

The public manifest at `/.well-known/talvy.json` and the guide at `/llms.txt` describe what the current visitor can use. Both responses are private and uncached. Automated browsers get `window.talvy` and, on supported browsers, compact WebMCP tools. The client uses `api-only` to preserve the storefront DOM.

| Caller | Access |
| --- | --- |
| Visitor | Active products and active variants through the browser API. Each request has its own memory store. Use IDs or inline relations across requests. |
| Signed-in shopper | Also their cart, orders with line items, and checkout attempts. Only cart quantity and removal can change immediately. |
| Administrator | Also fulfillment jobs and catalog sync status. The same ownership filters still apply to shopping data. |

`POST /api/mcp` uses Streamable HTTP. It requires the Better Auth session cookie and the store's canonical Origin under the existing proxy policy. There is no bearer or OAuth login for external MCP clients. Keep the cookie in the signed-in browser.

An administrator can request a retry for a fulfillment job in `needs_attention`. The user must open `/approvals/<id>` in the same session and choose Approve or Refuse. Only the server actions on that page can consume or cancel a request. The retry changes the job and writes the operator and reason in one transaction. An agent with full control of the signed-in browser can also press the button. Use a separate approval channel if that is outside the trust model.

The session store lives in one Node.js process. A restart loses references and pending approvals. Multiple instances need a shared store before rollout. This integration adds no migration.

## Verification

Run `node --test src/talvy/access.test.mjs` with PostgreSQL server tools on PATH. The database test uses `pg_config --bindir` when available. It starts a disposable cluster, applies the store migrations, signs in two test users through Better Auth, runs the checks as `app_runtime`, and verifies a single audit row as the test database owner. The anonymous test runs without PostgreSQL. Run `npm test` with Docker available to include the repository's separate migration tests.

## Adoption log

- The checkout already specified Zod `^4.6.7`. The requested range `^4.5.0` keeps the locked 4.6.7. npm installed the MCP SDK as a peer before the explicit dependency was added. A clean install resolved SDK 1.32.3 without peer overrides. npm warned about existing ESLint and esbuild-kit deprecations and unreviewed install scripts for agent-browser, esbuild and fsevents.
- Both `npx @talvy/cli@0.8.0 init --dry-run` and `init` listed 23 tables and 19 files. The CLI proposed 19 entities, including current and legacy users and accounts, customer names and internal payment records. It granted all signed-in callers access to several operational tables. The review printed those decisions. Only four session and verification tables were excluded automatically.
- The installed skill still says v0.7. It describes broader sign-in table exclusions than the CLI applied. The CLI suggests separate packages even with the umbrella package installed. Its default writes a session schema and recommends migration. The memory option is easy to miss. The draft also includes a starter card and lacks the browser bootstrap and the `/llms.txt` route.
- The store restricts Drizzle imports and rewrites unfamiliar paths to 404. The generated files needed changes in the data access layer and the routing allowlist. The runtime role cannot update orders, so the irreversible action retries fulfillment. The adapter needs scalar conversions for dates and decimal prices. The action summary callback receives rows while the execute callback also receives IDs.
- The MCP README exports three HTTP methods. The installed skill shows POST alone for stateless HTTP. Its bearer example uses a fixed session ID. This app keeps the actual Better Auth session ID across MCP, RPC and approval requests. The default RPC handler includes a confirmation endpoint, so the store explicitly allows only query, expand, action and approval status.
- The discovery handler produced an unauthenticated stub and an OAuth metadata link even with cookie authentication. A catalog-only reader supplies public discovery. The server card uses the published card builder without an OAuth link. The browser API normally skips WebMCP hosts. Setting `skipWhenWebMcpSupported` to false enables both. The browser action result nests the ID under `result.confirmation.confirmationId`. MCP returns it under `structuredContent.confirmation.confirmationId`.
- A denied admin read returned `FORBIDDEN`. The action lookup returned `NOT_FOUND` because its scope already excluded the row. A refused confirmation returns `CONFIRMATION_INVALID` on reuse. A completed one returns `CONFIRMATION_CONSUMED`.
- The CLI could not follow a spread of the shopper entity list in the admin runtime. Listing the entities explicitly removed that warning. The audit still cannot follow several route re-exports and repository calls.

## Static audit

Both runs of `npx @talvy/cli@0.8.0 audit --dir .` exited successfully. The baseline ran before dependency installation. The final run could also inspect the vendored package. The CLI changed its denominator from the database schema to the configured entities and relations.

| Check | Baseline | Integrated |
| --- | ---: | ---: |
| Tables | 23 | 23 |
| Entities | 0 | 6 |
| API routes judged | 1/13 | 5/18 |
| Field allowlists | 14/23 | 8/8 |
| Owner filters | 0/18 | 6/6 |
| Lazy bounded relations | 0/23 | 2/2 |
| Row isolation | 0 | 100 |
| Context efficiency | 34 | 100 |
| Discovery and actions | 0 | 100 |
| Exposure hygiene and overall score | Not judged | Not judged |
