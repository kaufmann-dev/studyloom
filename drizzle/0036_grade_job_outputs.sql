-- Grading jobs name the output of their answer, so deleting the output removes them and waits
-- while one runs. Those of answers already deleted with their output belong to nothing.
UPDATE "jobs"
SET "output_id" = "answers"."output_id"
FROM "answers"
WHERE "jobs"."kind" = 'grade' AND "jobs"."output_id" IS NULL AND "jobs"."answer_id" = "answers"."id";
--> statement-breakpoint
DELETE FROM "jobs"
WHERE "kind" = 'grade'
	AND NOT EXISTS (SELECT 1 FROM "answers" WHERE "answers"."id" = "jobs"."answer_id");
