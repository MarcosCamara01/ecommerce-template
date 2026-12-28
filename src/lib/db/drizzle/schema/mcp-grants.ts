import { text, timestamp } from "drizzle-orm/pg-core";

import { appPrivate } from "./namespace";
import { sessions } from "./users";

/** One Bearer token per login session. Deleting the session deletes its grant. */
export const mcpGrants = appPrivate.table("mcp_grants", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => sessions.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
