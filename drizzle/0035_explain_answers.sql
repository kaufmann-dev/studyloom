-- Explanations became worked solutions shown on request. Existing quizzes and lessons get theirs
-- written once by Claude from the sources they were made from (the migration-only explain job).
INSERT INTO "jobs" ("project_id", "output_id", "kind", "queue", "payload")
SELECT
	"project_id",
	"id",
	'explain',
	'background',
	jsonb_build_object('snapshot', "source_snapshot", 'modelId', "model_id")
FROM "outputs"
WHERE ("kind" = 'quiz' AND "quiz" IS NOT NULL) OR ("kind" = 'lesson' AND "lesson" IS NOT NULL);
