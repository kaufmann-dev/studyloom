-- Whether a quiz or lesson used the sources' exercises became where its questions come from.
UPDATE "outputs" SET "options" = ("options" - 'sourceExercises') || jsonb_build_object(
	'questionSource', CASE WHEN ("options"->>'sourceExercises')::boolean THEN 'both' ELSE 'new' END)
WHERE "options" ? 'sourceExercises';
--> statement-breakpoint
UPDATE "jobs" SET "payload" = ("payload" - 'sourceExercises') || jsonb_build_object(
	'questionSource', CASE WHEN ("payload"->>'sourceExercises')::boolean THEN 'both' ELSE 'new' END)
WHERE "payload" ? 'sourceExercises';
