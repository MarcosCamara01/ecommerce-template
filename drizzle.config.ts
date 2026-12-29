import { defineConfig } from "drizzle-kit";
import { config } from "dotenv";

config({ path: ".env.local" });

export default defineConfig({
  // talvy.ts stays out of the index, which client components import for its Zod schemas.
  schema: [
    "./src/lib/db/drizzle/schema/index.ts",
    "./src/lib/db/drizzle/schema/talvy.ts",
  ],
  out: "./drizzle/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DRIZZLE_OWNER_DATABASE_URL ??
      process.env.MIGRATION_DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
