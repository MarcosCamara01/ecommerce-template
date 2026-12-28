# `<talvy-card>` and servers that aren't Next.js

`<talvy-card>` shows an entity in any page: plain HTML, Vue, Astro, Angular, Svelte. In React, use `TalvyCard` from [nextjs.md](nextjs.md) instead.

- [Mounting the handler](#mounting-the-handler)
- [Using the element](#using-the-element)
- [Framework notes](#framework-notes)
- [Custom views](#custom-views)
- [WebMCP without React](#webmcp-without-react)

## Mounting the handler

`@talvy/next` only runs inside Next.js. `@talvy/core/http` has the same handlers as functions from a standard `Request` to a `Response`.

```ts
// src/server.ts
import { createTalvyFetchHandler, createTalvyWellKnownFetchHandler } from "@talvy/core/http";
import { Hono } from "hono";
import { getTalvyContext } from "./talvy/context";
import { talvyRuntime } from "./talvy/runtime";

export const handleTalvyRequest = createTalvyFetchHandler({
  runtime: talvyRuntime,
  getContext: getTalvyContext,
  // Runs after an action. Without it, cards keep showing the old rows.
  afterActionCard: async (ctx, entity) => {
    const { card } = await talvyRuntime.query(ctx, entity, {}, { actor: "human", recordUiEvent: false });
    return card;
  },
});

const manifest = createTalvyWellKnownFetchHandler({
  runtime: talvyRuntime,
  getContext: getTalvyContext,
  name: "Acme Catalog",
  endpoints: { rpc: "/api/talvy" },
});

export const app = new Hono();
app.all("/api/talvy/*", (c) => handleTalvyRequest(c.req.raw));
app.get("/.well-known/talvy.json", (c) => manifest(c.req.raw));
```

The last part of the path is the call, such as `query` or `confirm`, so mount it on everything below `/api/talvy`. The bodies are in [nextjs.md](nextjs.md#rpc-route).

- **Behind a proxy that ends TLS, set `allowedOrigins: ["https://app.example.com"]`.** The server sees plain HTTP and would refuse every POST from a browser with a 403. List only origins the team owns.
- Express has its own request. Mount `getRequestListener(handleTalvyRequest)` from `@hono/node-server` with `app.use("/api/talvy", ...)`, above `express.json()`.
- `npx @talvy/cli init` auto-detects Hono and Express (or pass `--framework hono` / `--framework express`) and generates `talvy/context.ts`, `talvy/mcp-context.ts`, `talvy/approvals.ts` and `talvy/routes.ts` exporting `talvyRoutes`. Mount it with `app.route("/", talvyRoutes)` in Hono or `app.use(talvyRoutes)` before `express.json()` in Express. On other servers, wire approvals yourself. Show `talvyRuntime.store.getConfirmation(ctx, id)` to the signed-in person, call `talvyRuntime.confirmAction(ctx, id)` on approve, call `talvyRuntime.cancelConfirmation(ctx, id)` on refuse, and check that POST with `validateOrigin(req)` from `@talvy/core/http`.

In Astro, add `src/pages/api/talvy/[...path].ts` with `export const prerender = false` and `export const ALL: APIRoute = ({ request }) => handleTalvyRequest(request)`.

An MCP route works the same way. `createTalvyMcpHttpHandler` from [mcp-webmcp.md](mcp-webmcp.md) also takes a `Request` and returns a `Response`. Answer 405 to non-POST requests on `/api/mcp` so `GET` does not hold an unused stream open. In Hono, write `app.all("/api/mcp", (c) => (c.req.method === "POST" ? mcpHandler(c.req.raw) : c.body(null, 405)))`.

**Vite dev proxy:** write `proxy: { "/api": { target: "http://localhost:3000", changeOrigin: false } }`. The short form `"/api": "http://localhost:3000"` rewrites the `Host` header, so every card gets a 403. Proxy `/.well-known` too if you use WebMCP.

## Using the element

```html
<talvy-card entity="products"></talvy-card>
<script type="module" src="/src/cards.ts"></script>
```

```ts
// src/cards.ts
import "@talvy/client"; // Defines <talvy-card>
import "./products-card";
```

The import needs a bundler such as Vite. It is safe to import during server rendering, where it does nothing.

| | Name | Use |
| --- | --- | --- |
| Attribute | `entity` | Load this entity when the element connects |
| Attribute | `endpoint` | RPC base URL, default `/api/talvy` |
| Attribute | `webmcp-declarative` | Opt in to W3C WebMCP `toolname`, `tooldescription`, and `toolparamdescription` attributes on default action forms (off by default) |
| Attribute | `approval-base-url` | Base URL for `/approvals/<id>` review links in pending confirmation banners |
| Attribute | `inline-confirm` | Opt in to showing an inline `Confirm` button even when an approval link is present (off by default to prevent accidental auto-approval) |
| Property | `actions` | Action descriptors (`TalvyDiscoveryAction[]`) rendered as accessible `<form>` controls in the default view |
| Property | `card` | Read the current card, or show one you already have |
| Property | `client` | Share a `createTalvyClient({ headers })` between cards |
| Event | `talvy-card-change` | `event.detail.card` is the new card |
| Event | `talvy-telemetry` | `event.detail.telemetry` counts SQL queries and clicks that needed no model |

- Without a custom view it renders a table, plus a pending confirmation banner when an action waits for approval. When `actions` metadata is provided, it renders accessible `<label>` and `<input>`/`<select>` action forms per row, marks irreversible forms as requiring separate human approval, hides the inline `Confirm` button by default when an approval link is shown, and uses the server approval URL or the configured approval base, defaulting to `/approvals/<id>`. Use the session that staged the request on the review page. An invalid target leaves the button hidden.
- `registerTalvyView` is reactive: calling it after `defineTalvyCardElement()` and element mount immediately re-renders matching connected `<talvy-card>` elements.
- There is no attribute for filters. Run the query yourself and assign the result: `el.card = (await client.query("products", { status: "active" })).card`.
- `entity` is read once. To show another entity in the same element, set `el.card = null` first.
- In TypeScript, use `document.querySelector<TalvyCardElementInstance>("talvy-card")`. The type comes from `@talvy/client`.

## Framework notes

| Framework | Setup | Passing a card |
| --- | --- | --- |
| Vue | `vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === "talvy-card" } } })` in `vite.config.ts` | `<talvy-card :card.prop="card" @talvy-card-change="onChange" />` |
| Angular | `schemas: [CUSTOM_ELEMENTS_SCHEMA]` in the component | `<talvy-card [card]="card" (talvy-card-change)="onChange($event)">` |
| Astro | `<script>import "../cards";</script>` in the page | Set `el.card` from that script |

Angular types `$event` as `Event`. Declare `onChange(event: Event)` and read `(event as CustomEvent<TalvyCardChangeDetail>).detail.card`. The type comes from `@talvy/client`.

## Custom views

Register a view to add buttons and your own layout. The function runs again on every change with an empty container.

```ts
// src/products-card.ts
import { isActionAvailable, registerTalvyView } from "@talvy/client";
import { z } from "zod";

const rowSchema = z.object({ id: z.number(), name: z.string(), status: z.string() });

registerTalvyView("products", (container, { card, busy, error, patchQuery, runAction, confirmAction }) => {
  // Failed calls come back in `error`, so there is nothing to handle here.
  const run = (call: Promise<unknown>) => void call.catch(() => undefined);

  const button = (label: string, onClick: () => void) => {
    const el = document.createElement("button");
    el.textContent = label;
    el.disabled = busy;
    el.addEventListener("click", onClick);
    return el;
  };

  const style = document.createElement("style");
  style.textContent = "li { display: flex; gap: 1rem } [role=alert] { color: crimson }";
  container.append(style);

  if (error !== null) {
    const alert = document.createElement("p");
    alert.setAttribute("role", "alert");
    alert.textContent = error;
    container.append(alert);
  }

  const pending = card.pendingConfirmation;
  if (pending !== undefined) {
    const notice = document.createElement("p");
    notice.append(
      pending.summary,
      button("Confirm", () => run(confirmAction(pending.confirmationId))),
      button("Cancel", () => run(patchQuery({}))),
    );
    container.append(notice);
  }

  const list = document.createElement("ul");
  for (const raw of card.rows) {
    const row = rowSchema.parse(raw);
    const item = document.createElement("li");
    item.append(`${row.name} (${row.status})`);
    // Ask about the row as it came. The schema above drops `_actions`.
    if (isActionAvailable(raw, "archive")) {
      item.append(
        button("Archive", () =>
          run(runAction("archive", { ids: [row.id], params: { reason: "Archived from card" } })),
        ),
      );
    }
    list.append(item);
  }
  container.append(button("Cheapest first", () => run(patchQuery({ orderBy: "priceCents:asc" }))), list);
  if (card.hasMore) {
    container.append(button("Next page", () => run(patchQuery({ offset: (card.offset ?? 0) + card.count }))));
  }
});
```

- **Never put row data in `innerHTML`.** Rows contain text written by users. `append` and `textContent` are safe.
- **Always render `pendingConfirmation`,** or irreversible actions can't be approved from the page.
- **An action replaces the card, including its query.** While an irreversible action waits, the card holds only the affected rows. After it ran, the card shows what the server sent back. If your view has filters, keep them in a variable outside the view function and pass them to `patchQuery` after the action and on Cancel.
- The view lives in a shadow root, so page CSS doesn't reach it. Add a `<style>` as above, use CSS variables, or set `el.part` and style it with `talvy-card::part(name)`.
- To use a framework component, mount it into `container` and return a function that unmounts it.
- To tell the assistant what a person picked, call `client.setUiState("products.selected", ids)`. The next chat message carries it, as described in [nextjs.md](nextjs.md#selections-the-agent-can-see).

## WebMCP without React

Read [the WebMCP section](mcp-webmcp.md#webmcp) first. If the page already shows a card for the entity, it can show the approval too:

```ts
// src/webmcp.ts
import { createTalvyClient, type TalvyCardElementInstance } from "@talvy/client";
import { registerTalvyWebMcp } from "@talvy/client/webmcp";

const cardsOf = (entity: string) =>
  [...document.querySelectorAll<TalvyCardElementInstance>("talvy-card")].filter((el) => el.card?.entity === entity);

// Cards don't notice what an agent changes. The response to an executed action has a fresh card, so show that.
const client = createTalvyClient({
  fetch: async (input, init) => {
    const response = await fetch(input, init);
    if (response.ok && String(input).endsWith("/action")) {
      const { card } = await response.clone().json();
      for (const el of card ? cardsOf(card.entity) : []) {
        // Leave a card alone while it waits for approval.
        if (!el.card?.pendingConfirmation) el.card = card;
      }
    }
    return response;
  },
});

registerTalvyWebMcp({
  client,
  onConfirmationRequired: (pending) => {
    const [el] = cardsOf(pending.entity);
    if (!el?.card) return console.warn("No card on this page can show the approval", pending);
    el.card = { ...el.card, pendingConfirmation: pending };
    el.scrollIntoView();
  },
}).catch((error: unknown) => console.error("WebMCP registration failed", error));
```

If agents can reach entities that have no card on the page, build a small dialog that shows `pending.summary` and calls `client.confirm(pending.confirmationId)` on click.
