CREATE TABLE `wager_adjustments` (
	`id` text PRIMARY KEY NOT NULL,
	`site` text NOT NULL,
	`username` text NOT NULL,
	`amount` real NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`applies_at` integer DEFAULT (unixepoch()) NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
