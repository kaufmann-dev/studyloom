-- Lesson answers move to the shared answers table with their ids, and their grading jobs follow.
INSERT INTO "answers" ("id", "output_id", "attempt_id", "question_id", "values", "result", "score", "max_score", "status", "feedback", "created_at")
SELECT "id", "output_id", NULL, "question_id", "values", "result", "score", "max_score", "status", "feedback", "created_at"
FROM "lesson_answers";
--> statement-breakpoint
UPDATE "jobs" SET "answer_id" = "lesson_answer_id" WHERE "lesson_answer_id" IS NOT NULL;
--> statement-breakpoint
-- A quiz attempt handed in a whole part (older ones the whole quiz) with one grade per question.
-- Each becomes one attempt per part it graded, holding one checked answer per question; a written
-- answer that was never graded can be checked again.
CREATE TEMPORARY TABLE "attempt_grades" AS
SELECT a."id" AS old_id, a."output_id", a."created_at", part.value->>'id' AS part_id,
	grade.value AS grade,
	COALESCE((
		SELECT given.value->'values' FROM jsonb_array_elements(a."answers") AS given(value)
		WHERE given.value->>'questionId' = grade.value->>'questionId' LIMIT 1
	), '{}'::jsonb) AS given
FROM "attempts" AS a
JOIN "outputs" AS o ON o."id" = a."output_id"
CROSS JOIN LATERAL jsonb_array_elements(a."grades") AS grade(value)
CROSS JOIN LATERAL jsonb_array_elements(o."quiz"->'chapters') AS chapter(value)
CROSS JOIN LATERAL jsonb_array_elements(chapter.value->'parts') AS part(value)
WHERE a."part_id" IS NULL
	AND jsonb_path_exists(part.value->'questions', '$[*] ? (@.id == $id)', jsonb_build_object('id', grade.value->'questionId'));
--> statement-breakpoint
CREATE TEMPORARY TABLE "attempt_parts" AS
SELECT old_id, "output_id", "created_at", part_id, gen_random_uuid() AS new_id
FROM (SELECT DISTINCT old_id, "output_id", "created_at", part_id FROM "attempt_grades") AS parts;
--> statement-breakpoint
INSERT INTO "attempts" ("id", "output_id", "answers", "grades", "max_score", "status", "part_id", "created_at")
SELECT new_id, "output_id", '[]'::jsonb, '[]'::jsonb, 0, 'complete', part_id, "created_at" FROM "attempt_parts";
--> statement-breakpoint
INSERT INTO "answers" ("output_id", "attempt_id", "question_id", "values", "result", "score", "max_score", "status", "feedback", "created_at")
SELECT g."output_id", p.new_id, g.grade->>'questionId', g.given, g.grade,
	(g.grade->>'score')::real, (g.grade->>'maxScore')::real,
	CASE WHEN g.grade->>'state' = 'pending' THEN 'failed' ELSE 'graded' END, '', g."created_at"
FROM "attempt_grades" AS g
JOIN "attempt_parts" AS p ON p.old_id = g.old_id AND p.part_id = g.part_id;
--> statement-breakpoint
DELETE FROM "jobs" WHERE "attempt_id" IS NOT NULL;
--> statement-breakpoint
DELETE FROM "attempts" WHERE "part_id" IS NULL;
--> statement-breakpoint
DROP TABLE "attempt_grades", "attempt_parts";
