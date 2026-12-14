CREATE TABLE "packdraw_wagers" (
	"leaderboard_id" uuid NOT NULL,
	"packdraw_uid" text NOT NULL,
	"username" text NOT NULL,
	"wagered" numeric(14, 2) DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "packdraw_wagers_leaderboard_id_packdraw_uid_pk" PRIMARY KEY("leaderboard_id","packdraw_uid")
);
--> statement-breakpoint
ALTER TABLE "leaderboards" ADD COLUMN "site" text DEFAULT 'roobet' NOT NULL;--> statement-breakpoint
ALTER TABLE "packdraw_wagers" ADD CONSTRAINT "packdraw_wagers_leaderboard_id_leaderboards_id_fk" FOREIGN KEY ("leaderboard_id") REFERENCES "public"."leaderboards"("id") ON DELETE cascade ON UPDATE no action;