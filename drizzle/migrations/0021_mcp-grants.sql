CREATE TABLE "app_private"."mcp_grants" (
	"session_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_grants_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "app_private"."mcp_grants" ADD CONSTRAINT "mcp_grants_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "app_private"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app_private.mcp_grants TO app_runtime;
