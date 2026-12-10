-- Questions carry no points and every question counts the same: a grade's score is how right it
-- is, from 0 to 1, and a question's is the mean of its fields'. Stored grades are converted, and
-- the fields of stored quizzes and lessons lose their points.
CREATE OR REPLACE FUNCTION studyloom_field_share(field jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
	SELECT (field - 'max') || jsonb_build_object('score', CASE WHEN (field->>'max')::float8 > 0
		THEN (field->>'score')::float8 / (field->>'max')::float8 ELSE 0 END)
$$;
--> statement-breakpoint
UPDATE "answers" AS a SET "result" = (a."result" - 'maxScore') || (
	SELECT jsonb_build_object(
		'fields', COALESCE(jsonb_agg(studyloom_field_share(field.value) ORDER BY field.n), '[]'::jsonb),
		'score', COALESCE(avg((studyloom_field_share(field.value)->>'score')::float8), 0)
	)
	FROM jsonb_array_elements(a."result"->'fields') WITH ORDINALITY AS field(value, n)
)
WHERE jsonb_typeof(a."result"->'fields') = 'array';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studyloom_question_without_points(question jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
	SELECT question || jsonb_build_object('fields', COALESCE((
		SELECT jsonb_agg(field.value - 'points' ORDER BY field.n)
		FROM jsonb_array_elements(question->'fields') WITH ORDINALITY AS field(value, n)
	), '[]'::jsonb))
$$;
--> statement-breakpoint
UPDATE "outputs" AS o SET "lesson" = jsonb_set(o."lesson", '{lesson,chapters}', COALESCE((
	SELECT jsonb_agg(jsonb_set(chapter.value, '{parts}', COALESCE((
		SELECT jsonb_agg(jsonb_set(part.value, '{sections}', COALESCE((
			SELECT jsonb_agg(jsonb_set(section.value, '{questions}', COALESCE((
				SELECT jsonb_agg(studyloom_question_without_points(question.value) ORDER BY question.n)
				FROM jsonb_array_elements(section.value->'questions') WITH ORDINALITY AS question(value, n)
			), '[]'::jsonb)) ORDER BY section.n)
			FROM jsonb_array_elements(part.value->'sections') WITH ORDINALITY AS section(value, n)
		), '[]'::jsonb)) ORDER BY part.n)
		FROM jsonb_array_elements(chapter.value->'parts') WITH ORDINALITY AS part(value, n)
	), '[]'::jsonb)) ORDER BY chapter.n)
	FROM jsonb_array_elements(o."lesson"->'lesson'->'chapters') WITH ORDINALITY AS chapter(value, n)
), '[]'::jsonb))
WHERE jsonb_typeof(o."lesson"->'lesson'->'chapters') = 'array';
--> statement-breakpoint
UPDATE "outputs" AS o SET "quiz" = jsonb_set(o."quiz", '{chapters}', COALESCE((
	SELECT jsonb_agg(jsonb_set(chapter.value, '{parts}', COALESCE((
		SELECT jsonb_agg(jsonb_set(part.value, '{questions}', COALESCE((
			SELECT jsonb_agg(studyloom_question_without_points(question.value) ORDER BY question.n)
			FROM jsonb_array_elements(part.value->'questions') WITH ORDINALITY AS question(value, n)
		), '[]'::jsonb)) ORDER BY part.n)
		FROM jsonb_array_elements(chapter.value->'parts') WITH ORDINALITY AS part(value, n)
	), '[]'::jsonb)) ORDER BY chapter.n)
	FROM jsonb_array_elements(o."quiz"->'chapters') WITH ORDINALITY AS chapter(value, n)
), '[]'::jsonb))
WHERE jsonb_typeof(o."quiz"->'chapters') = 'array';
--> statement-breakpoint
DROP FUNCTION studyloom_question_without_points(jsonb);
--> statement-breakpoint
DROP FUNCTION studyloom_field_share(jsonb);
