import "server-only";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { defineAction, type TalvyContext } from "talvy/core";
import { createDrizzlePgEntity } from "talvy/drizzle/pg";
import { z } from "zod";

import { db } from "@/lib/db/drizzle/connection";
import {
  replayTransitionValues,
  transitionSourcePredicate,
} from "@/lib/db/drizzle/repositories/fulfillment-state-machine";
import { cartItems } from "@/lib/db/drizzle/schema/cart";
import { catalogSyncOperations } from "@/lib/db/drizzle/schema/catalog-sync";
import { checkoutIntents } from "@/lib/db/drizzle/schema/checkout";
import {
  fulfillmentReplayAudit,
  fulfillmentWork,
} from "@/lib/db/drizzle/schema/fulfillment";
import { orderItems, orderProducts } from "@/lib/db/drizzle/schema/orders";
import { productsItems, productsVariants } from "@/lib/db/drizzle/schema/products";

const isoDate = z.preprocess(
  (value) => value instanceof Date ? value.toISOString() : value,
  z.iso.datetime(),
);

export const isAdmin = (ctx: TalvyContext) => ctx.roles.includes("admin");
const adminOnly = (ctx: TalvyContext) => isAdmin(ctx) ? sql`true` : sql`false`;

// The public catalog follows the storefront's archive filters, including variants.
export const productsEntity = createDrizzlePgEntity({
  name: "products",
  description: "Active products and color variants. Prices are in EUR.",
  db,
  table: productsItems,
  schema: z.object({ price: z.coerce.number() }),
  expose: ["id", "name", "description", "price", "category", "img"],
  compactPreview: ({ id, name, price, category }) => ({ id, name, price, category }),
  scope: (_, table) => isNull(table.archivedAt),
  filters: {
    id: ["eq", "in"],
    name: ["eq", "contains"],
    category: ["eq"],
    price: ["eq", "gte", "lte"],
  },
  relations: {
    variants: {
      table: productsVariants,
      localKey: "id",
      targetKey: "productId",
      cardinality: "many",
      lazy: true,
      maxItemsPerParent: 20,
      expose: ["id", "productId", "color"],
      scope: (_, table) => isNull(table.archivedAt),
    },
  },
});

const cartScope = (ctx: TalvyContext, table: typeof cartItems) =>
  eq(table.userId, ctx.userId);

export const cartItemsEntity = createDrizzlePgEntity({
  name: "cartItems",
  description: "The signed-in shopper's cart lines with variant color and productId",
  db,
  table: cartItems,
  expose: ["id", "variantId", "quantity", "size"],
  scope: cartScope,
  filters: { id: ["eq"], variantId: ["eq"], size: ["eq"] },
  relations: {
    variant: {
      table: productsVariants,
      localKey: "variantId",
      targetKey: "id",
      cardinality: "one",
      lazy: false,
      expose: ["id", "productId", "color"],
      scope: (_, table) => isNull(table.archivedAt),
    },
  },
  actions: {
    setQuantity: defineAction({
      risk: "reversible",
      description: "Set the quantity of the selected cart lines",
      params: { quantity: z.int32().positive() },
      authorize: ({ ctx }) => ctx.userId.length > 0,
      execute: async ({ ctx, ids, params, tx }) => {
        const updated = await tx
          .update(cartItems)
          .set({ quantity: params.quantity, updatedAt: new Date() })
          .where(and(cartScope(ctx, cartItems), inArray(cartItems.id, ids.map(Number))))
          .returning({ id: cartItems.id });
        return { updatedCount: updated.length };
      },
    }),
    removeItem: defineAction({
      risk: "reversible",
      description: "Remove the selected cart lines",
      params: {},
      authorize: ({ ctx }) => ctx.userId.length > 0,
      execute: async ({ ctx, ids, tx }) => {
        const deleted = await tx
          .delete(cartItems)
          .where(and(cartScope(ctx, cartItems), inArray(cartItems.id, ids.map(Number))))
          .returning({ id: cartItems.id });
        return { removedCount: deleted.length };
      },
    }),
  },
});

const orderScope = (ctx: TalvyContext, table: typeof orderItems) =>
  eq(table.userId, ctx.userId);

export const ordersEntity = createDrizzlePgEntity({
  name: "orders",
  description: "The shopper's orders and purchased items. Unit amounts are in minor currency units.",
  db,
  table: orderItems,
  schema: z.object({ deliveryDate: isoDate, createdAt: isoDate.nullable() }),
  expose: ["id", "deliveryDate", "orderNumber", "status", "createdAt"],
  scope: orderScope,
  defaultOrderBy: { field: "createdAt", direction: "desc" },
  filters: { id: ["eq"], orderNumber: ["eq"], status: ["eq"] },
  relations: {
    items: {
      table: orderProducts,
      localKey: "id",
      targetKey: "orderId",
      cardinality: "many",
      lazy: true,
      maxItemsPerParent: 25,
      expose: [
        "id", "orderId", "variantId", "quantity", "size",
        "unitAmount", "currency", "productName", "variantColor",
      ],
      scope: (ctx, table) => inArray(
        table.orderId,
        db.select({ id: orderItems.id }).from(orderItems).where(orderScope(ctx, orderItems)),
      ),
    },
  },
});

export const checkoutIntentsEntity = createDrizzlePgEntity({
  name: "checkoutIntents",
  description: "The shopper's checkout attempts and expiration dates",
  db,
  table: checkoutIntents,
  schema: z.object({ expiresAt: isoDate, createdAt: isoDate }),
  expose: ["id", "expiresAt", "createdAt"],
  scope: (ctx, table) => eq(table.userId, ctx.userId),
  defaultOrderBy: { field: "createdAt", direction: "desc" },
  filters: { id: ["eq"] },
});

export const fulfillmentWorkEntity = createDrizzlePgEntity({
  name: "fulfillmentWork",
  description: "Fulfillment jobs for store administrators",
  db,
  table: fulfillmentWork,
  schema: z.object({ nextAttemptAt: isoDate, updatedAt: isoDate }),
  expose: ["id", "state", "attemptCount", "nextAttemptAt", "orderId", "updatedAt"],
  authorizeRead: isAdmin,
  scope: adminOnly,
  defaultOrderBy: { field: "updatedAt", direction: "desc" },
  filters: { id: ["eq"], state: ["eq"], orderId: ["eq"] },
  actions: {
    replayWork: defineAction({
      risk: "irreversible",
      description: "Requeue failed fulfillment jobs and record the reason in the audit log",
      params: { reason: z.string().trim().min(1).max(500) },
      authorize: ({ ctx }) => isAdmin(ctx),
      available: ({ row }) => row.state === "needs_attention",
      guard: ({ rows }) =>
        rows.every((row) => row.state === "needs_attention")
          ? { ok: true }
          : { ok: false, reason: "Only jobs that need attention can be retried." },
      summarize: ({ rows, params }) =>
        `Retry fulfillment for job IDs ${rows.map((row) => row.id).join(", ")}. Reason: ${params.reason}`,
      execute: async ({ ctx, ids, params, tx }) => {
        const replayed = await tx
          .update(fulfillmentWork)
          .set(replayTransitionValues())
          .where(and(
            adminOnly(ctx),
            inArray(fulfillmentWork.id, ids.map(Number)),
            transitionSourcePredicate(fulfillmentWork.state, "replay"),
          ))
          .returning({ checkoutSessionId: fulfillmentWork.checkoutSessionId });
        if (replayed.length !== ids.length) {
          throw new Error("Fulfillment jobs changed during approval");
        }
        await tx.insert(fulfillmentReplayAudit).values(
          replayed.map(({ checkoutSessionId }) => ({
            targetKind: "work",
            targetId: checkoutSessionId,
            priorState: "needs_attention",
            operatorUserId: ctx.userId,
            reason: params.reason,
          })),
        );
        return { replayedCount: replayed.length };
      },
    }),
  },
});

export const catalogSyncOperationsEntity = createDrizzlePgEntity({
  name: "catalogSyncOperations",
  description: "Catalog synchronization status for store administrators",
  db,
  table: catalogSyncOperations,
  schema: z.object({ nextAttemptAt: isoDate, updatedAt: isoDate }),
  expose: ["id", "productId", "action", "state", "attemptCount", "nextAttemptAt", "updatedAt"],
  authorizeRead: isAdmin,
  scope: adminOnly,
  defaultOrderBy: { field: "updatedAt", direction: "desc" },
  filters: { id: ["eq"], productId: ["eq"], action: ["eq"], state: ["eq"] },
});
