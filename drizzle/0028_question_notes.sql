-- Every option and every closed field except a multiselect carries a note (why) on the decision a
-- learner can get wrong; stored questions get empty ones where none was written. The spoken
-- feedback on a whole question, which the notes replace, is removed.
CREATE OR REPLACE FUNCTION studyloom_question_notes(question jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
	SELECT (question - 'feedback') || jsonb_build_object('fields', COALESCE((
		SELECT jsonb_agg(
			CASE WHEN field.value->>'type' IN ('essay', 'multiselect') THEN field.value
				ELSE jsonb_build_object('why', '') || field.value END
			|| CASE WHEN jsonb_typeof(field.value->'options') = 'array' THEN jsonb_build_object('options', (
				SELECT jsonb_agg(jsonb_build_object('why', '') || option.value ORDER BY option.n)
				FROM jsonb_array_elements(field.value->'options') WITH ORDINALITY AS option(value, n)
			)) ELSE '{}'::jsonb END
			ORDER BY field.n)
		FROM jsonb_array_elements(question->'fields') WITH ORDINALITY AS field(value, n)
	), '[]'::jsonb))
$$;
--> statement-breakpoint
UPDATE "outputs" AS o SET "lesson" = jsonb_set(o."lesson", '{lesson,chapters}', (
	SELECT jsonb_agg(jsonb_set(chapter.value, '{parts}', (
		SELECT jsonb_agg(jsonb_set(part.value, '{sections}', (
			SELECT jsonb_agg(jsonb_set(section.value, '{questions}', COALESCE((
				SELECT jsonb_agg(studyloom_question_notes(question.value) ORDER BY question.n)
				FROM jsonb_array_elements(section.value->'questions') WITH ORDINALITY AS question(value, n)
			), '[]'::jsonb)) ORDER BY section.n)
			FROM jsonb_array_elements(part.value->'sections') WITH ORDINALITY AS section(value, n)
		)) ORDER BY part.n)
		FROM jsonb_array_elements(chapter.value->'parts') WITH ORDINALITY AS part(value, n)
	)) ORDER BY chapter.n)
	FROM jsonb_array_elements(o."lesson"->'lesson'->'chapters') WITH ORDINALITY AS chapter(value, n)
))
WHERE jsonb_typeof(o."lesson"->'lesson'->'chapters') = 'array';
--> statement-breakpoint
UPDATE "outputs" AS o SET "quiz" = jsonb_set(o."quiz", '{chapters}', (
	SELECT jsonb_agg(jsonb_set(chapter.value, '{parts}', (
		SELECT jsonb_agg(jsonb_set(part.value, '{questions}', COALESCE((
			SELECT jsonb_agg(studyloom_question_notes(question.value) ORDER BY question.n)
			FROM jsonb_array_elements(part.value->'questions') WITH ORDINALITY AS question(value, n)
		), '[]'::jsonb)) ORDER BY part.n)
		FROM jsonb_array_elements(chapter.value->'parts') WITH ORDINALITY AS part(value, n)
	)) ORDER BY chapter.n)
	FROM jsonb_array_elements(o."quiz"->'chapters') WITH ORDINALITY AS chapter(value, n)
))
WHERE jsonb_typeof(o."quiz"->'chapters') = 'array';
--> statement-breakpoint
DROP FUNCTION studyloom_question_notes(jsonb);
