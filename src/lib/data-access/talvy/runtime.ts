import "server-only";

import {
  createMemorySessionStore,
  createTalvyRuntime,
  type SessionStore,
  type TalvyContext,
} from "talvy/core";

import {
  cartItemsEntity,
  catalogSyncOperationsEntity,
  checkoutIntentsEntity,
  fulfillmentWorkEntity,
  isAdmin,
  ordersEntity,
  productsEntity,
} from "./entities";

declare global {
  var talvySessionStore: SessionStore | undefined;
}

// Next.js bundles the MCP route and the approval page separately.
const store = (globalThis.talvySessionStore ??= createMemorySessionStore());
const shopperEntities = [
  productsEntity,
  cartItemsEntity,
  ordersEntity,
  checkoutIntentsEntity,
];
const shopper = createTalvyRuntime({ entities: shopperEntities, store });
const admin = createTalvyRuntime({
  entities: [
    productsEntity,
    cartItemsEntity,
    ordersEntity,
    checkoutIntentsEntity,
    fulfillmentWorkEntity,
    catalogSyncOperationsEntity,
  ],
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
