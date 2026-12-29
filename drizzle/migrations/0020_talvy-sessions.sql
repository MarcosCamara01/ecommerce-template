CREATE TABLE "app_private"."talvy_confirmations" (
	"confirmation_id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"entity" text NOT NULL,
	"action" text NOT NULL,
	"ids_json" text NOT NULL,
	"params_json" text NOT NULL,
	"payload_hash" text NOT NULL,
	"summary" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" bigint NOT NULL,
	"consumed_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_private"."talvy_ledger_entries" (
	"seq" serial PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"epoch" integer NOT NULL,
	"turn" integer NOT NULL,
	"kind" text NOT NULL,
	"payload_json" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "talvy_ledger_entries_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "app_private"."talvy_refs" (
	"ref_id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"entity" text NOT NULL,
	"ids_json" text NOT NULL,
	"query_json" text NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"created_turn" integer NOT NULL,
	"expires_at" bigint NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_private"."talvy_sessions" (
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"current_turn" integer DEFAULT 0 NOT NULL,
	"current_epoch" integer DEFAULT 0 NOT NULL,
	"epoch_start_turn" integer DEFAULT 0 NOT NULL,
	"epoch_tokens_est" integer DEFAULT 0 NOT NULL,
	"milestone_json" text,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "talvy_sessions_tenant_id_user_id_session_id_pk" PRIMARY KEY("tenant_id","user_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "app_private"."talvy_ui_events" (
	"seq" serial PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"entity" text NOT NULL,
	"event_type" text NOT NULL,
	"summary_json" text NOT NULL,
	"consumed_at_turn" integer,
	"created_at" bigint NOT NULL,
	CONSTRAINT "talvy_ui_events_id_unique" UNIQUE("id")
);
--> statement-breakpoint
CREATE TABLE "app_private"."talvy_ui_state" (
	"tenant_id" text NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"state_key" text NOT NULL,
	"value_json" text NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "talvy_ui_state_tenant_id_user_id_session_id_state_key_pk" PRIMARY KEY("tenant_id","user_id","session_id","state_key")
);
--> statement-breakpoint
CREATE INDEX "idx_talvy_confirmations_session_status" ON "app_private"."talvy_confirmations" USING btree ("tenant_id","user_id","session_id","status");--> statement-breakpoint
CREATE INDEX "idx_talvy_ledger_session_epoch_kind" ON "app_private"."talvy_ledger_entries" USING btree ("tenant_id","user_id","session_id","epoch","kind","seq");--> statement-breakpoint
CREATE INDEX "idx_talvy_refs_session_entity" ON "app_private"."talvy_refs" USING btree ("tenant_id","user_id","session_id","entity");--> statement-breakpoint
CREATE INDEX "idx_talvy_ui_events_session_pending" ON "app_private"."talvy_ui_events" USING btree ("tenant_id","user_id","session_id","consumed_at_turn","seq");--> statement-breakpoint
-- Refs and confirmations change state. The rest is only appended, read and pruned.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  app_private.talvy_confirmations,
  app_private.talvy_refs
TO app_runtime;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON
  app_private.talvy_ledger_entries,
  app_private.talvy_sessions,
  app_private.talvy_ui_events
TO app_runtime;--> statement-breakpoint
GRANT SELECT, DELETE ON app_private.talvy_ui_state TO app_runtime;--> statement-breakpoint
GRANT USAGE ON SEQUENCE
  app_private.talvy_ledger_entries_seq_seq,
  app_private.talvy_ui_events_seq_seq
TO app_runtime;
