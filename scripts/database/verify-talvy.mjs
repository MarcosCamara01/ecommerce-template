import assert from "node:assert/strict";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

import { GET as manifest } from "../../src/app/.well-known/talvy.json/route.ts";
import { GET as llmsTxt } from "../../src/app/llms.txt/route.ts";
import { GET as prune } from "../../src/app/api/cron/talvy-sessions/route.ts";
import { POST as mcp } from "../../src/app/api/mcp/route.ts";
import { POST as rpc } from "../../src/app/api/talvy/[...talvy]/route.ts";
import { issueMcpGrant, revokeMcpGrant } from "../../src/lib/data-access/talvy/grants.ts";
import { runtimeFor } from "../../src/lib/data-access/talvy/runtime.ts";
import { db } from "../../src/lib/db/drizzle/connection.ts";
import { mcpGrants } from "../../src/lib/db/drizzle/schema/mcp-grants.ts";
import { accounts, sessions, users } from "../../src/lib/db/drizzle/schema/users.ts";
import { getTalvyContext } from "../../src/talvy/context.ts";
import { auth } from "../../src/utils/auth.ts";

assert.equal(process.env.DATABASE_URL, process.env.TALVY_TEST_DATABASE);
assert.equal(new URL(process.env.DATABASE_URL).hostname, "127.0.0.1");

const origin = process.env.APP_URL;
const update = { entity: "cartItems", action: "setQuantity", ids: [1], params: { quantity: 3 } };

function post(path, body, cookie = "") {
  return new NextRequest(origin + path, {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
}

function call(segment, body) {
  return rpc(post("/api/talvy/" + segment, body), { params: Promise.resolve({ talvy: [segment] }) });
}

/** What a client outside the browser sends: no Origin and no cookie unless a test adds one. */
function external(authorization, method = "tools/list", params = {}, headers = {}) {
  return mcp(new NextRequest(origin + "/api/mcp", {
    method: "POST",
    headers: {
      authorization,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
}

async function assertRejected(authorization, headers) {
  const response = await external(authorization, "tools/list", {}, headers);
  assert.equal(response.status, 401, authorization);
  assert.equal(response.headers.get("www-authenticate"), 'Bearer error="invalid_token"');
  assert.equal((await response.json()).error.code, "UNAUTHORIZED");
}

async function callTool(name, args, { cookie, token }) {
  const response = token
    ? await external(`Bearer ${token}`, "tools/call", { name, arguments: args })
    : await mcp(post("/api/mcp", {
        jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
      }, cookie));
  assert.equal(response.status, 200);
  const { result } = await response.json();
  assert.ok(!result.isError, JSON.stringify(result.content));
  return result.structuredContent;
}

const jobState = async (admin) =>
  (await runtimeFor(admin).query(admin, "fulfillmentWork")).card.rows[0].state;

async function anonymous() {
  const response = await manifest(new NextRequest(origin + "/.well-known/talvy.json"));
  assert.deepEqual((await response.json()).entities.map((entity) => entity.name), ["products"]);
  const badBearerDiscovery = await manifest(new NextRequest(origin + "/.well-known/talvy.json", {
    headers: { authorization: "Basic YTpi" },
  }));
  assert.equal(badBearerDiscovery.status, 401);
  assert.equal(badBearerDiscovery.headers.get("www-authenticate"), 'Bearer error="invalid_token"');
  for (const entity of ["cartItems", "orders", "checkoutIntents", "fulfillmentWork", "users"]) {
    const read = await call("query", { entity });
    assert.equal((await read.json()).error.code, "INVALID_ENTITY");
  }
  const crossOriginRead = await rpc(new NextRequest(origin + "/api/talvy/query", {
    method: "POST",
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    body: JSON.stringify({ entity: "products" }),
  }), { params: Promise.resolve({ talvy: ["query"] }) });
  assert.equal(crossOriginRead.status, 403);
  assert.equal((await call("action", update)).status, 401);
  assert.equal((await call("confirm", { confirmationId: "conf_forged" })).status, 401);
  assert.equal((await call("ui-state", { key: "k", value: 1 })).status, 404);
  const write = await mcp(post("/api/mcp", {
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "talvy_act", arguments: update },
  }));
  assert.equal(write.status, 401);
  assert.equal(write.headers.get("www-authenticate"), "Bearer");
  // Malformed credentials fail before any lookup. This scenario has no database to ask.
  for (const authorization of ["", "Bearer", "Bearer ", "Bearer a b", "Bearer a,b", "Basic YTpi", "Token abc"]) {
    await assertRejected(authorization);
  }
}

async function signIn(userId) {
  const password = crypto.randomUUID();
  await db.insert(accounts).values({
    id: userId, userId, accountId: userId, providerId: "credential",
    password: await hashPassword(password),
  });
  const response = await auth.api.signInEmail({
    body: { email: `${userId}@example.test`, password },
    asResponse: true,
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
  const ctx = await getTalvyContext({ headers: new Headers({ cookie }) });
  assert.equal(ctx.userId, userId);
  return { ctx, cookie };
}

async function store() {
  const { ctx: alice, cookie: aliceCookie } = await signIn("alice");
  const { ctx: bob, cookie } = await signIn("bob");
  const shopper = runtimeFor(alice);
  const admin = runtimeFor(bob);
  const read = async (ctx, entity) => (await runtimeFor(ctx).query(ctx, entity)).card;

  const discovery = await manifest(new NextRequest(origin + "/.well-known/talvy.json", {
    headers: { cookie },
  }));
  assert.deepEqual((await discovery.json()).entities.map((entity) => entity.name).sort(), [
    "cartItems", "catalogSyncOperations", "checkoutIntents", "fulfillmentWork", "orders", "products",
  ]);

  const catalog = await call("query", { entity: "products", params: { limit: 20 } });
  const { card } = await catalog.json();
  assert.equal(card.totalCount, 22);
  assert.equal(card.hasMore, true);
  // Cookie-less HTTP agents can read public products without an Origin header.
  const headlessCatalog = await rpc(new NextRequest(origin + "/api/talvy/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ entity: "products", where: { id: { in: [1, 2] } } }),
  }), { params: Promise.resolve({ talvy: ["query"] }) });
  assert.equal(headlessCatalog.status, 200);
  assert.equal((await headlessCatalog.json()).count, 2);
  const variants = await shopper.expand(alice, "products", { ids: [1], relations: ["variants"] });
  assert.deepEqual(variants.items[0].data.variants, [{ id: 1, productId: 1, color: "blue" }]);
  const aliceCart = await read(alice, "cartItems");
  assert.deepEqual(aliceCart.rows[0].variant, { id: 1, productId: 1, color: "blue" });
  assert.doesNotMatch(JSON.stringify(aliceCart.rows), /stripeId|price_private/i);

  for (const entity of ["cartItems", "orders", "checkoutIntents"]) {
    const mine = await read(alice, entity);
    assert.deepEqual(mine.ids, [entity === "checkoutIntents" ? "a" : 1]);
    assert.deepEqual((await read(bob, entity)).ids, [entity === "checkoutIntents" ? "b" : 2]);
    assert.doesNotMatch(JSON.stringify(mine.rows), /userId|email|address|phone|stripe|checkoutSessionId/i);
  }
  const lines = await shopper.expand(alice, "orders", { ids: [1], relations: ["items"] });
  assert.deepEqual(lines.items[0].data.items.map((row) => row.productName), ["Tee"]);
  await assert.rejects(shopper.expand(alice, "orders", {
    ids: [2], relations: ["items"],
  }), { code: "NOT_FOUND" });
  await assert.rejects(shopper.executeAction(alice, "orders", "cancelOrder", {
    ids: [2], params: {},
  }), { code: "INVALID_INPUT" });
  assert.equal((await read(bob, "orders")).rows[0].status, "confirmed");
  await assert.rejects(shopper.executeAction(alice, "cartItems", "setQuantity", {
    ids: [1, 2], params: update.params,
  }), { code: "NOT_FOUND" });
  await assert.rejects(shopper.executeAction(alice, "cartItems", "removeItem", {
    ids: [2], params: {},
  }), { code: "NOT_FOUND" });
  assert.equal((await read(alice, "cartItems")).rows[0].quantity, 1);
  await shopper.executeAction(alice, "cartItems", "setQuantity", {
    ids: update.ids, params: update.params,
  });
  assert.equal((await read(alice, "cartItems")).rows[0].quantity, 3);
  await shopper.executeAction(alice, "cartItems", "removeItem", { ids: [1], params: {} });
  assert.equal((await read(alice, "cartItems")).count, 0);
  assert.equal((await read(bob, "cartItems")).rows[0].quantity, 1);

  for (const name of ["fulfillmentWork", "catalogSyncOperations"]) {
    assert.equal(shopper.entities.has(name), false);
    await assert.rejects(admin.query(alice, name), { code: "FORBIDDEN" });
    assert.equal((await read(bob, name)).count, 1);
  }

  const replay = { ids: [1], params: { reason: "Retry after recovery" } };
  await assert.rejects(
    admin.executeAction(alice, "fulfillmentWork", "replayWork", replay),
    { code: "NOT_FOUND" },
  );

  const request = { entity: "fulfillmentWork", action: "replayWork", ...replay };
  const staged = await callTool("talvy_act", request, { cookie });
  assert.equal(staged.status, "awaiting_human_confirmation");
  assert.equal(await jobState(bob), "needs_attention");
  const id = staged.confirmation.confirmationId;
  assert.equal(staged.approvalUrl, origin + "/approvals/" + id);
  const direct = await rpc(post("/api/talvy/confirm", { confirmationId: id }, cookie), {
    params: Promise.resolve({ talvy: ["confirm"] }),
  });
  assert.equal(direct.status, 403);
  for (const other of [{ ...bob, userId: "alice" }, { ...bob, sessionId: "two" }]) {
    await assert.rejects(admin.confirmAction(other, id), { code: "NOT_FOUND" });
  }
  await admin.cancelConfirmation(bob, id, "Refused by user");
  assert.equal((await admin.checkApproval(bob, id)).status, "refused");
  await assert.rejects(admin.confirmAction(bob, id), { code: "CONFIRMATION_INVALID" });
  assert.equal(await jobState(bob), "needs_attention");

  // The next process has to find these in PostgreSQL.
  const orders = await callTool("talvy_query", { entity: "orders" }, { cookie: aliceCookie });
  // The agent that asks is outside the browser. The approval belongs to the login behind its token.
  const { token: aliceToken } = await issueMcpGrant(alice.sessionId);
  const { token: bobToken } = await issueMcpGrant(bob.sessionId);
  const pending = await callTool("talvy_act", request, { token: bobToken });
  assert.equal(pending.status, "awaiting_human_confirmation");
  assert.equal(await jobState(bob), "needs_attention");
  return {
    aliceCookie,
    bobCookie: cookie,
    aliceToken,
    bobToken,
    ref: orders.ref,
    confirmationId: pending.confirmation.confirmationId,
  };
}

/** Continues in a new process, with its own store and connections, from what store() left behind. */
async function resume({ aliceCookie, bobCookie, aliceToken, bobToken, ref, confirmationId }) {
  const contextOf = (cookie) => getTalvyContext({ headers: new Headers({ cookie }) });
  const [alice, bob] = await Promise.all([contextOf(aliceCookie), contextOf(bobCookie)]);
  const admin = runtimeFor(bob);

  const reread = await callTool("talvy_query", { entity: "orders", ref, include: ["items"] }, { cookie: aliceCookie });
  assert.match(JSON.stringify(reread), /"Tee"/);
  assert.doesNotMatch(JSON.stringify(reread), /"Private"/);
  for (const other of [{ ...alice, userId: "bob" }, { ...alice, sessionId: bob.sessionId }]) {
    assert.equal(await admin.store.getRef(other, ref), null);
  }

  await bearer({ alice, aliceCookie, aliceToken, bobCookie, bobToken, confirmationId });

  const check = () => callTool("talvy_check", { confirmationId }, { token: bobToken });
  assert.equal((await check()).status, "waiting");
  // Two people pressing Approve at once: PostgreSQL lets one through.
  const decisions = await Promise.allSettled([
    admin.confirmAction(bob, confirmationId),
    admin.confirmAction(bob, confirmationId),
  ]);
  const executed = decisions.filter(({ value }) => value?.status === "executed");
  const refused = decisions.filter(({ reason }) => reason?.code === "CONFIRMATION_CONSUMED");
  assert.deepEqual([executed.length, refused.length], [1, 1]);
  assert.equal((await check()).status, "executed");
  assert.equal(await jobState(bob), "pending");
  await revocation({ alice, aliceCookie, bob, bobCookie, bobToken });
}

async function bearer({ alice, aliceCookie, aliceToken, bobCookie, bobToken, confirmationId }) {
  const toolNames = async (token) =>
    (await (await external(`Bearer ${token}`)).json()).result.tools.map((tool) => tool.name).sort();
  assert.deepEqual(await toolNames(aliceToken), ["talvy_act", "talvy_query"]);
  assert.deepEqual(await toolNames(bobToken), ["talvy_act", "talvy_check", "talvy_query"]);

  const aliceBearerDiscovery = await manifest(new NextRequest(origin + "/.well-known/talvy.json", {
    headers: { authorization: `Bearer ${aliceToken}` },
  }));
  assert.equal(aliceBearerDiscovery.status, 200);
  assert.deepEqual((await aliceBearerDiscovery.json()).entities.map((entity) => entity.name).sort(), [
    "cartItems", "checkoutIntents", "orders", "products",
  ]);
  const bobBearerLlms = await llmsTxt(new NextRequest(origin + "/llms.txt", {
    headers: { authorization: `Bearer ${bobToken}` },
  }));
  assert.equal(bobBearerLlms.status, 200);
  assert.match(await bobBearerLlms.text(), /fulfillmentWork/);
  const badBearerWithCookieDiscovery = await manifest(new NextRequest(origin + "/.well-known/talvy.json", {
    headers: { authorization: "Bearer mcp_forged", cookie: aliceCookie },
  }));
  assert.equal(badBearerWithCookieDiscovery.status, 401);

  const orderNumbers = async (token) =>
    JSON.stringify(await callTool("talvy_query", { entity: "orders" }, { token })).match(/\b100[12]\b/g);
  assert.deepEqual(await orderNumbers(aliceToken), ["1001"]);
  assert.deepEqual(await orderNumbers(bobToken), ["1002"]);
  const jobs = await callTool("talvy_query", { entity: "fulfillmentWork" }, { token: bobToken });
  assert.equal(jobs.rows.length, 1);

  const refusedTool = async (token, name, args) => {
    const response = await external(`Bearer ${token}`, "tools/call", { name, arguments: args });
    const { result, error } = await response.json();
    assert.ok(error || result.isError, `${name} must fail`);
    return JSON.stringify(error ?? result.content);
  };
  await refusedTool(aliceToken, "talvy_query", { entity: "fulfillmentWork" });
  assert.match(
    await refusedTool(aliceToken, "talvy_act", { entity: "cartItems", action: "removeItem", ids: [2] }),
    /NOT_FOUND/,
  );

  // No tool, RPC route or browser context lets the token decide its own request.
  for (const name of ["talvy_confirm", "talvy_cancel", "confirmAction"]) {
    await refusedTool(bobToken, name, { confirmationId });
  }
  const headers = { origin, authorization: `Bearer ${bobToken}`, "content-type": "application/json" };
  for (const segment of ["query", "confirm", "confirmations", "action"]) {
    const response = await rpc(new NextRequest(`${origin}/api/talvy/${segment}`, {
      method: "POST", headers, body: JSON.stringify(segment === "query" ? { entity: "products" } : { confirmationId }),
    }), { params: Promise.resolve({ talvy: [segment] }) });
    assert.equal(response.status, 401, segment);
  }
  assert.equal(await getTalvyContext({ headers: new Headers(headers) }), null);
  assert.equal(
    await getTalvyContext({ headers: new Headers({ cookie: `better-auth.session_token=${bobToken}` }) }),
    null,
  );

  // A session cookie's own value is no Bearer token, and a bad token never falls back to a good cookie.
  const cookieValue = decodeURIComponent(bobCookie.split("=")[1]);
  for (const forged of ["mcp_forged", cookieValue, cookieValue.split(".")[0], alice.sessionId]) {
    await assertRejected(`Bearer ${forged}`, { cookie: aliceCookie, origin });
  }
}

async function revocation({ alice, aliceCookie, bob, bobCookie, bobToken }) {
  const accepts = async (token) => (await external(`Bearer ${token}`)).status === 200;

  const { token: replaced } = await issueMcpGrant(alice.sessionId);
  const { token: current } = await issueMcpGrant(alice.sessionId);
  await assertRejected(`Bearer ${replaced}`);
  assert.ok(await accepts(current));
  await revokeMcpGrant(alice.sessionId);
  await assertRejected(`Bearer ${current}`);

  const past = new Date(Date.now() - 1000);
  const future = new Date(Date.now() + 60_000);
  const { token } = await issueMcpGrant(alice.sessionId);
  const setAndExpect = async (table, column, value, live) => {
    await db.update(table).set({ [column]: value });
    assert.equal(await accepts(token), live, `${column}=${value}`);
  };
  await setAndExpect(mcpGrants, "expiresAt", past, false);
  await setAndExpect(mcpGrants, "expiresAt", future, true);
  await setAndExpect(sessions, "expiresAt", past, false);
  await setAndExpect(sessions, "expiresAt", future, true);
  await setAndExpect(users, "banned", true, false);
  await setAndExpect(users, "banned", false, true);

  // Demotion applies to the next call.
  await db.update(users).set({ role: "user" }).where(eq(users.id, bob.userId));
  const demoted = await external(`Bearer ${bobToken}`, "tools/call", {
    name: "talvy_query", arguments: { entity: "fulfillmentWork" },
  });
  assert.equal((await demoted.json()).result.isError, true);

  await auth.api.signOut({ headers: new Headers({ cookie: bobCookie, origin }) });
  await assertRejected(`Bearer ${bobToken}`);
  assert.ok(await accepts(token));
  assert.ok(await getTalvyContext({ headers: new Headers({ cookie: aliceCookie }) }));
}

/** The caller has aged every row. Only the sweep, running as app_runtime, may remove them. */
async function sweep() {
  const run = (secret) => prune(new NextRequest(origin + "/api/cron/talvy-sessions", {
    headers: { authorization: `Bearer ${secret}` },
  }));
  assert.equal((await run("wrong")).status, 401);
  assert.equal((await run(process.env.CRON_SECRET)).status, 200);
}

try {
  if (process.argv[2] === "anonymous") await anonymous();
  else if (process.argv[2] === "store") console.log(JSON.stringify(await store()));
  else if (process.argv[2] === "resume") await resume(JSON.parse(process.env.TALVY_TEST_STATE));
  else if (process.argv[2] === "sweep") await sweep();
  else throw new Error("Missing test scenario");
} finally {
  await db.$client.end();
}
