CREATE TABLE "raffle_ticket_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raffle_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"tickets" integer NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"giveaway_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN "raffle_id" uuid;--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN "raffle_ticket_count" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN "repeat" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "giveaways" ADD COLUMN "repeat_of" uuid;--> statement-breakpoint
ALTER TABLE "raffle_tickets" ADD COLUMN "wager_tickets" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "raffle_tickets" ADD COLUMN "referral_tickets" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "raffle_tickets" ADD COLUMN "stream_tickets" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "raffle_tickets" ADD COLUMN "manual_tickets" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "raffle_winners" ADD COLUMN "prize_label" text;--> statement-breakpoint
ALTER TABLE "raffles" ADD COLUMN "prize_labels" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "raffles" ADD COLUMN "referral_tickets" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "raffles" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referrer_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referred_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "referral_code" text;--> statement-breakpoint
ALTER TABLE "raffle_ticket_grants" ADD CONSTRAINT "raffle_ticket_grants_raffle_id_raffles_id_fk" FOREIGN KEY ("raffle_id") REFERENCES "public"."raffles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_ticket_grants" ADD CONSTRAINT "raffle_ticket_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_ticket_grants" ADD CONSTRAINT "raffle_ticket_grants_giveaway_id_giveaways_id_fk" FOREIGN KEY ("giveaway_id") REFERENCES "public"."giveaways"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raffle_ticket_grants" ADD CONSTRAINT "raffle_ticket_grants_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "raffle_grants_raffle_user_idx" ON "raffle_ticket_grants" USING btree ("raffle_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "raffle_grants_giveaway_user_idx" ON "raffle_ticket_grants" USING btree ("giveaway_id","user_id");--> statement-breakpoint
ALTER TABLE "giveaways" ADD CONSTRAINT "giveaways_raffle_id_raffles_id_fk" FOREIGN KEY ("raffle_id") REFERENCES "public"."raffles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_referrer_id_users_id_fk" FOREIGN KEY ("referrer_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "raffles_slug_idx" ON "raffles" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "users_referral_code_idx" ON "users" USING btree ("referral_code");--> statement-breakpoint
CREATE INDEX "users_referrer_idx" ON "users" USING btree ("referrer_id");--> statement-breakpoint
-- Raffles frozen before this change only ever had wager tickets.
UPDATE "raffle_tickets" SET "wager_tickets" = "tickets";