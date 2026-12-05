ALTER TABLE "jobs" ADD COLUMN "limit_provider" text;
--> statement-breakpoint
-- Jobs stopped by a usage limit carried the provider only at the start of their error text.
UPDATE "jobs"
SET "limit_provider" = 'Claude'
WHERE "status" = 'paused' OR "error" LIKE 'Your Claude usage limit is reached%';
--> statement-breakpoint
-- Earlier failed jobs carried the reported UTC reset only in their error.
UPDATE "jobs"
SET "resets_at" = (
	substring("error" from 'until (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC') || ':00+00'
)::timestamptz
WHERE "limit_provider" = 'Claude'
	AND "resets_at" IS NULL
	AND "error" ~ 'until \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC';
--> statement-breakpoint
UPDATE "jobs"
SET "limit_provider" = 'ElevenLabs'
WHERE "error" LIKE 'ElevenLabs credits are used up%';
--> statement-breakpoint
UPDATE "jobs"
SET "limit_provider" = 'Gemini'
WHERE "error" LIKE 'The Gemini image quota is used up%';
