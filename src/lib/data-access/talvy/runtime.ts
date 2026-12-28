import "server-only";

import {
  createMemorySessionStore,
  createTalvyRuntime,
  type TalvyContext,
} from "talvy/core";
import { createDrizzlePgSessionStore } from "talvy/drizzle/pg";

import { db } from "@/lib/db/drizzle/connection";
// Binds Talvy's own tables to app_private before the store renders any SQL.
import "@/lib/db/drizzle/schema/talvy";

import {
  cartItemsEntity,
  catalogSyncOperationsEntity,
  checkoutIntentsEntity,
  fulfillmentWorkEntity,
  isAdmin,
  ordersEntity,
  productsEntity,
} from "./entities";
import { pruneMcpGrants } from "./grants";

const RETENTION_MS = 24 * 60 * 60 * 1000;

const store = createDrizzlePgSessionStore(db);
const shopperEntities = [
  productsEntity,
  cartItemsEntity,
  ordersEntity,
  checkoutIntentsEntity,
];
const shopper = createTalvyRuntime({ entities: shopperEntities, store });
const admin = createTalvyRuntime({
  entities: [...shopperEntities, fulfillmentWorkEntity, catalogSyncOperationsEntity],
  store,
});

export function runtimeFor(ctx: TalvyContext | null) {
  if (ctx) return isAdmin(ctx) ? admin : shopper;
  // Anonymous reads must never share refs or history with another request.
  return createTalvyRuntime({
    entities: [productsEntity],
    store: createMemorySessionStore(),
  });
}

/** Deletes expired grants, refs and confirmations a day after they expire, and the history of idle sessions. */
export async function pruneTalvySessions() {
  await pruneMcpGrants();
  await store.pruneExpired({ olderThanMs: RETENTION_MS });
}
