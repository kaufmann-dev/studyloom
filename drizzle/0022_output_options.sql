ALTER TABLE "outputs" ADD COLUMN "options" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- An output has the id of the job that created it, whose payload still holds the choices. The
-- payload carries defaults for options of other kinds, so each kind takes only its own.
UPDATE "outputs" AS o SET "options" = jsonb_strip_nulls(jsonb_build_object(
	'coverage', CASE WHEN o."kind" <> 'summary' THEN j."payload"->'coverage' END,
	'questionStyles', CASE WHEN o."kind" IN ('quiz', 'lesson') THEN j."payload"->'questionStyles' END))
FROM "jobs" AS j WHERE j."id" = o."id";
--> statement-breakpoint
UPDATE "outputs" AS o SET "lesson" = jsonb_set(o."lesson", '{voice,mode}',
	CASE WHEN EXISTS (SELECT 1 FROM "jobs" AS v WHERE v."output_id" = o."id" AND v."kind" = 'voice')
		THEN '"all"'::jsonb ELSE '"onDemand"'::jsonb END)
WHERE jsonb_typeof(o."lesson"->'voice') = 'object';
