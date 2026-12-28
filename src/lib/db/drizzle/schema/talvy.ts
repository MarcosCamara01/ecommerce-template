import { getTableConfig } from "drizzle-orm/pg-core";
import {
  talvyPgConfirmations,
  talvyPgLedgerEntries,
  talvyPgRefs,
  talvyPgSessions,
  talvyPgUiEvents,
  talvyPgUiState,
} from "talvy/drizzle/pg";

import { appPrivate } from "./namespace";

// Talvy 0.8.1 declares its tables without a schema and has no option to set one,
// so its SQL would target "public". The session store renders these same objects.
const drizzleSchema = Symbol.for("drizzle:Schema");
for (const table of [
  talvyPgConfirmations,
  talvyPgLedgerEntries,
  talvyPgRefs,
  talvyPgSessions,
  talvyPgUiEvents,
  talvyPgUiState,
]) {
  Reflect.set(table, drizzleSchema, appPrivate.schemaName);
  const { name, schema } = getTableConfig(table);
  if (schema !== appPrivate.schemaName) {
    throw new Error(`Talvy table ${name} is not bound to ${appPrivate.schemaName}`);
  }
}

export {
  talvyPgConfirmations,
  talvyPgLedgerEntries,
  talvyPgRefs,
  talvyPgSessions,
  talvyPgUiEvents,
  talvyPgUiState,
};
