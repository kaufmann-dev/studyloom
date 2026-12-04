-- Exercises are sorted into the sets their source puts them in. Snapshots frozen before hold no
-- sorted exercises.
UPDATE "outputs"
SET "source_snapshot" = (
	SELECT jsonb_agg("source" || '{"exercises": []}'::jsonb)
	FROM jsonb_array_elements("source_snapshot") AS "source"
)
WHERE jsonb_typeof("source_snapshot") = 'array' AND jsonb_array_length("source_snapshot") > 0;
--> statement-breakpoint
UPDATE "jobs"
SET "payload" = jsonb_set(
	"payload",
	'{snapshot}',
	(
		SELECT jsonb_agg("source" || '{"exercises": []}'::jsonb)
		FROM jsonb_array_elements("payload" -> 'snapshot') AS "source"
	)
)
WHERE jsonb_typeof("payload" -> 'snapshot') = 'array'
	AND jsonb_array_length("payload" -> 'snapshot') > 0;
--> statement-breakpoint
-- Sources already extracted are sorted once from their stored text, without reading them again:
-- an ingest job that only sorts, which puts the source back as it was.
WITH "targets" AS (
	SELECT "m"."id", "m"."project_id", "m"."status", "m"."notes"
	FROM "materials" AS "m"
	WHERE "m"."status" IN ('ready', 'partial')
		AND EXISTS (
			SELECT 1 FROM "source_chunks" AS "c"
			WHERE "c"."material_id" = "m"."id" AND "c"."kind" IN ('exercise', 'solution')
		)
		AND NOT EXISTS (
			SELECT 1 FROM "jobs" AS "j"
			WHERE "j"."material_id" = "m"."id" AND "j"."status" IN ('queued', 'running')
		)
), "moved" AS (
	UPDATE "materials" SET "status" = 'processing', "updated_at" = now()
	WHERE "id" IN (SELECT "id" FROM "targets")
)
INSERT INTO "jobs" ("project_id", "material_id", "kind", "queue", "payload")
SELECT
	"project_id",
	"id",
	'ingest',
	'background',
	jsonb_build_object(
		'sortOnly', true,
		'previous', jsonb_build_object('status', "status", 'notes', "notes")
	)
FROM "targets";
