import assert from "node:assert/strict";
import { hashPassword } from "better-auth/crypto";
import { NextRequest } from "next/server";

import { GET as manifest } from "../../src/app/.well-known/talvy.json/route.ts";
import { GET as prune } from "../../src/app/api/cron/talvy-sessions/route.ts";
import { POST as mcp } from "../../src/app/api/mcp/route.ts";
import { POST as rpc } from "../../src/app/api/talvy/[...talvy]/route.ts";
import { runtimeFor } from "../../src/lib/data-access/talvy/runtime.ts";
import { db } from "../../src/lib/db/drizzle/connection.ts";
import { accounts } from "../../src/lib/db/drizzle/schema/users.ts";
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

async function callTool(name, args, cookie) {
  const response = await mcp(post("/api/mcp", {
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
  for (const entity of ["cartItems", "orders", "checkoutIntents", "fulfillmentWork", "users"]) {
    const read = await call("query", { entity });
    assert.equal((await read.json()).error.code, "INVALID_ENTITY");
  }
  assert.equal((await call("action", update)).status, 401);
  assert.equal((await call("confirm", { confirmationId: "conf_forged" })).status, 401);
  assert.equal((await call("ui-state", { key: "k", value: 1 })).status, 404);
  const write = await mcp(post("/api/mcp", {
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "talvy_act", arguments: update },
  }));
  assert.equal(write.status, 401);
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
  const variants = await shopper.expand(alice, "products", { ids: [1], relations: ["variants"] });
  assert.deepEqual(variants.items[0].data.variants, [{ id: 1, productId: 1, color: "blue" }]);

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
  const staged = await callTool("talvy_act", request, cookie);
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
  const orders = await callTool("talvy_query", { entity: "orders" }, aliceCookie);
  const pending = await callTool("talvy_act", request, cookie);
  return {
    aliceCookie,
    bobCookie: cookie,
    ref: orders.ref,
    confirmationId: pending.confirmation.confirmationId,
  };
}

/** Continues in a new process, with its own store and connections, from what store() left behind. */
async function resume({ aliceCookie, bobCookie, ref, confirmationId }) {
  const contextOf = (cookie) => getTalvyContext({ headers: new Headers({ cookie }) });
  const [alice, bob] = await Promise.all([contextOf(aliceCookie), contextOf(bobCookie)]);
  const admin = runtimeFor(bob);

  const reread = await callTool("talvy_query", { entity: "orders", ref, include: ["items"] }, aliceCookie);
  assert.match(JSON.stringify(reread), /"Tee"/);
  assert.doesNotMatch(JSON.stringify(reread), /"Private"/);
  for (const other of [{ ...alice, userId: "bob" }, { ...alice, sessionId: bob.sessionId }]) {
    assert.equal(await admin.store.getRef(other, ref), null);
  }

  const check = () => callTool("talvy_check", { confirmationId }, bobCookie);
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
