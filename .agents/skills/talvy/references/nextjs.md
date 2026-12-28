# Next.js App Router and the AI SDK

These routes use the context, entities and runtime from `SKILL.md`. Paths are the defaults Talvy's clients look for.

- [RPC route](#rpc-route): needed by cards, WebMCP and approvals
- [Chat route](#chat-route)
- [Chat UI](#chat-ui)
- [Card views](#card-views)
- [Selections the agent can see](#selections-the-agent-can-see)
- [Several conversations per login](#several-conversations-per-login)
- [Build settings](#build-settings)

## RPC route

```ts
// src/app/api/talvy/[...talvy]/route.ts
import { createTalvyHandler } from "@talvy/next";
import { getTalvyContext } from "@/talvy/context";
import { talvyRuntime } from "@/talvy/runtime";

export const { GET, POST } = createTalvyHandler({
  runtime: talvyRuntime,
  getContext: getTalvyContext,
  // Runs after an action executes. Without it, cards keep showing the old rows.
  afterActionCard: async (ctx, entity) => {
    const { card } = await talvyRuntime.query(ctx, entity, {}, { actor: "human", recordUiEvent: false });
    return card;
  },
});
```

Talvy's clients call it for you. To test it with `curl`, send the session cookie and one of these bodies:

| `POST` | Body |
| --- | --- |
| `/api/talvy/query` | `{ "entity": "products", "params": { "status": "active", "orderBy": "priceCents:asc", "limit": 50 } }` |
| `/api/talvy/expand` | `{ "entity": "products", "ids": [1], "relations": ["reviews"] }` |
| `/api/talvy/action` | `{ "entity": "products", "action": "archive", "ids": [1], "params": { "reason": "Test" } }` |
| `/api/talvy/confirm` | `{ "confirmationId": "conf_..." }` for human approval |
| `/api/talvy/confirmations` | `{ "confirmationId": "conf_..." }` for a read-only status check |
| `/api/talvy/ui-state` | `{ "key": "products.selected", "value": [1, 2] }`. `GET` returns the stored state |

- Same-origin requests are accepted by default. Add other front ends to `allowedOrigins`, and set `requireOrigin: true` to also refuse requests without an `Origin` header.
- `getLiveState(ctx)` is optional. It returns extra state, such as a cart count, with every response. React reads it from `useTalvy().liveState`.

## Chat route

`buildPromptMessages` rebuilds the conversation from Talvy's ledger and adds what the user clicked since the last turn. So the client sends only the new message, and every turn has to be saved with `commitAssistantTurn`. Skip that call and the model forgets the conversation.

```ts
// src/app/api/chat/route.ts
import { anthropic } from "@ai-sdk/anthropic";
import {
  buildPromptMessages,
  commitAssistantTurn,
  extractToolCallsFromSteps,
  talvyToAiTools,
  verifyAiSdkResult,
} from "@talvy/ai-sdk";
import { createUIMessageStream, createUIMessageStreamResponse, stepCountIs, streamText } from "ai";
import { z } from "zod";
import { getTalvyContext } from "@/talvy/context";
import { talvyRuntime } from "@/talvy/runtime";

const bodySchema = z.object({ message: z.string().trim().min(1).max(4000) });

// Keep this text static so providers can cache it. Never interpolate user or tenant data.
const SYSTEM_PROMPT = `You help staff manage the product catalog. Use the tools for every fact.
When a tool returns awaiting_human_confirmation, nothing has happened yet: say what is waiting and ask the user to press Confirm on the card.
A <talvy_ui_state> block holds what the user picked on the page. "These" means the ids in "products.selected" of the latest block.`;

const writeTools = talvyRuntime
  .getToolDescriptors()
  .filter((tool) => tool.kind === "act")
  .map((tool) => tool.name);

export async function POST(req: Request) {
  const ctx = await getTalvyContext(req);
  if (ctx === null) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid message" }, { status: 400 });
  const userMessage = body.data.message;

  const prompt = await buildPromptMessages({
    runtime: talvyRuntime,
    ctx,
    systemPrompt: SYSTEM_PROMPT,
    userMessage,
  });

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      const result = streamText({
        model: anthropic("claude-sonnet-5-6"),
        system: prompt.system,
        messages: prompt.messages,
        tools: talvyToAiTools({ runtime: talvyRuntime, ctx }),
        stopWhen: stepCountIs(6),
      });
      writer.merge(result.toUIMessageStream());

      const steps = await result.steps;
      // Tell the UI what the tools really did, whatever the model's text claims.
      const outcome = verifyAiSdkResult({ steps, expectedWriteTools: writeTools });
      if (outcome.kind !== "unconfirmed") {
        writer.write({ type: "data-talvyOutcome", data: outcome });
      }

      await commitAssistantTurn({
        runtime: talvyRuntime,
        ctx,
        userMessage,
        renderedUserMessage: prompt.renderedUserMessage,
        assistantText: await result.text,
        toolCalls: extractToolCallsFromSteps(steps),
      });
    },
  });

  return createUIMessageStreamResponse({ stream });
}
```

- `verifyAiSdkResult` returns `confirmed` (with a receipt), `awaiting_human_confirmation`, `outcome_unknown` (with `receiptId` and `reason`), `rejected` (with a reason) or `unconfirmed`. The last one means no write tool ran, which is normal for a question.
- Pass `renderedUserMessage` back unchanged, so the saved history matches what the model saw.
- To give a chat only some entities, use `talvyToAiTools({ runtime, ctx, entities: ["products"] })`.
- Tool failures reach the model as `{ isError: true, error: { code, message, hint } }`, and it usually recovers by itself.
- **Talvy drops the conversation after 20 turns or about 12,000 tokens.** It keeps a short record of recent results and actions, but not what anyone said. For longer chats, set `ledger: { compactionTurnInterval: 60, compactionTokenThreshold: 50_000 }` in `createTalvyRuntime`. Every message then costs more, so tell the user.
- To save tokens in long chats, set `optimization: { deduplicate: true }` on the runtime. Rows that are already in the history then come back as `{ id, _seen: true }`. Only do this on a runtime that serves nothing but chats, because it breaks MCP.

## Chat UI

```tsx
// src/components/assistant.tsx
"use client";

import { useChat } from "@ai-sdk/react";
import { TalvyMessageCards } from "@talvy/ai-sdk/client";
import { createTalvyClient } from "@talvy/client";
import { TalvyProvider } from "@talvy/react";
import { DefaultChatTransport } from "ai";
import { useState } from "react";
import { productsView } from "./products-view";

const client = createTalvyClient();
const transport = new DefaultChatTransport({
  api: "/api/chat",
  prepareSendMessagesRequest: ({ messages }) => ({
    body: {
      message: messages.at(-1)?.parts.map((part) => (part.type === "text" ? part.text : "")).join(""),
    },
  }),
});

export function Assistant() {
  const { messages, sendMessage, status } = useChat({ transport });
  const [input, setInput] = useState("");

  async function send() {
    setInput("");
    // A row checked a moment ago has to reach the server before the message that says "these".
    await client.flushUiState();
    await sendMessage({ text: input });
  }

  return (
    <TalvyProvider client={client} views={[productsView]}>
      {messages.map((message) => (
        <article key={message.id}>
          {message.parts.map((part, index) => part.type === "text" && <p key={index}>{part.text}</p>)}
          <TalvyMessageCards message={message} />
        </article>
      ))}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (input.trim() !== "") void send();
        }}
      >
        <input value={input} onChange={(event) => setInput(event.target.value)} />
        <button disabled={status !== "ready"}>Send</button>
      </form>
    </TalvyProvider>
  );
}
```

- Cards have to sit inside `TalvyProvider`. Clicks on them go to the RPC route and never call the model.
- To put each card where its tool ran, render the parts in order and use `extractTalvyCards({ parts: [part] })` with `TalvyCard`.
- **Inline `include` carries the card.** Passing `include: ["reviews"]` on `talvy_query` returns the card with lazy children attached. Standalone ref-expand results (`ref` + `include`) have no card; render `output.items` (`[{ id: 1, data: { reviews: [...] } }]`) if needed.

## Card views

Entities without a view get a plain table with a Confirm button, which is enough to approve actions. Add a view when people should be able to filter or act.

```tsx
// src/components/products-view.tsx
"use client";

import { isActionAvailable } from "@talvy/client";
import { defineEntityView, useAgentState, type EntityViewProps } from "@talvy/react";
import { z } from "zod";

interface ProductRow {
  id: number;
  name: string;
  priceCents: number;
}

const idsSchema = z.array(z.number());

function ProductsView({ card, busy, error, patchQuery, runAction, confirmAction }: EntityViewProps<ProductRow>) {
  const [selected, setSelected, selection] = useAgentState("products.selected", [], { parse: idsSchema.parse });
  const pending = card.pendingConfirmation;
  const offset = card.offset ?? 0;
  const problem = error ?? selection.error;
  // Rejected calls already land in `error`, so there is nothing else to handle.
  const ignore = () => undefined;

  return (
    <section aria-busy={busy}>
      <button disabled={busy} onClick={() => void patchQuery({ orderBy: "priceCents:asc" }).catch(ignore)}>
        Cheapest first
      </button>
      {problem !== null && <p role="alert">{problem}</p>}
      {pending !== undefined && (
        <p>
          {pending.summary}{" "}
          <button disabled={busy} onClick={() => void confirmAction(pending.confirmationId).catch(ignore)}>
            Confirm
          </button>
          <button disabled={busy} onClick={() => void patchQuery({}).catch(ignore)}>
            Cancel
          </button>
        </p>
      )}
      <ul>
        {card.rows.map((row) => (
          <li key={row.id}>
            <label>
              <input
                type="checkbox"
                disabled={selection.isLoading}
                checked={selected.includes(row.id)}
                onChange={(event) =>
                  setSelected((ids) => (event.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id)))
                }
              />
              {row.name}: {(row.priceCents / 100).toFixed(2)}
            </label>{" "}
            <button
              disabled={busy || !isActionAvailable(row, "archive")}
              onClick={() =>
                void runAction("archive", { ids: [row.id], params: { reason: "Archived from card" } }).catch(ignore)
              }
            >
              Archive
            </button>
          </li>
        ))}
      </ul>
      <button disabled={busy || offset === 0} onClick={() => void patchQuery({ offset: 0 }).catch(ignore)}>
        First page
      </button>
      <button
        disabled={busy || card.hasMore !== true}
        onClick={() => void patchQuery({ offset: offset + card.count }).catch(ignore)}
      >
        Next page
      </button>
      {card.totalCount !== undefined && <span> {card.totalCount} products</span>}
    </section>
  );
}

export const productsView = defineEntityView("products", ProductsView);
```

- **Always render `pendingConfirmation`.** Irreversible actions are staged for clicks too, so a view without a Confirm button leaves them stuck.
- **An action replaces the card, including its query.** While an irreversible action waits, the card holds only the affected rows. After it ran, the card shows what `afterActionCard` returned. If your view has filters, keep them in `useState` and call `patchQuery(filters)` after the action and on Cancel.
- A refused or failed action leaves the rows alone and puts the reason in `error`.
- `EntityViewProps<ProductRow>` types the rows and checks nothing at run time. The rows come from your own server, so that is enough unless the entity and the page are deployed apart. Then parse them with Zod.
- Pass `isActionAvailable` the row from `card.rows`. A schema that drops unknown fields also drops `_actions`.
- `patchQuery` merges into the current query. Pass `null` or `""` to remove a filter. `patchQuery({})` reloads the page you are on.
- To show a card outside a chat, load one with `useTalvy().queryEntity("products")` and render `<TalvyCard card={response.card} />` from `@talvy/react`.

## Selections the agent can see

`useAgentState(key, initialValue, { parse })` works like `useState`, for something the assistant should know about, such as checked rows, a chosen size or two products to compare. `ProductsView` above uses it for its checkboxes. Changing it calls no model. If it changed since the last message, `buildPromptMessages` starts the next one with it:

```text
<talvy_ui_state untrusted="true">
{"products.selected":[8,6]}
</talvy_ui_state>

archive these
```

- Tell the model in the system prompt what each key means, as in the chat route above.
- Disable the control while `isLoading` is true. A change made before the stored value arrives replaces it.
- Call `client.flushUiState()` before you send a message. Without it, the last click can arrive too late.
- Pass `parse`, because the stored value may come from an older version of the page. When it throws, the hook uses the initial value.
- Store ids, not records. A session holds 16 keys of up to 4 KB each, and the prompt cuts each value at 1,000 characters.
- Components that use the same key share the value. It belongs to the session, so it survives a reload.
- Server code can write it with `talvyRuntime.store.setUiState(ctx, "products.selected", [])`, for example after an action has used the selection. An open page shows that after `client.getUiState()`.

## Several conversations per login

The ledger holds one history per `sessionId`. With the context from `SKILL.md`, two chats in the same login share it.

If the app has separate conversations, send the conversation id as a header from both the chat transport and the card client. Check that the conversation belongs to the user, and use it as `sessionId` in `getTalvyContext`. Both routes must resolve the same value, or approving an action staged in the chat fails with `NOT_FOUND`.

```tsx
// src/components/conversation-provider.tsx
"use client";

import { createTalvyClient } from "@talvy/client";
import { TalvyProvider } from "@talvy/react";
import { useMemo, type ReactNode } from "react";

export function ConversationProvider({ id, children }: { id: string; children: ReactNode }) {
  const client = useMemo(() => createTalvyClient({ headers: { "x-conversation-id": id } }), [id]);
  return <TalvyProvider client={client}>{children}</TalvyProvider>;
}
```

## Build settings

Drivers with native or WASM files must stay out of the bundle. Next.js already does that for `@libsql/client`, `pg` and `@prisma/client`. PGlite needs `serverExternalPackages: ["@electric-sql/pglite"]` in `next.config.ts`. The `@talvy/*` packages need no configuration.
