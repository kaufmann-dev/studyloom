-- Every lesson question names the beat it follows. The questions of stored lessons were all asked
-- after their section's last beat, so that is where they stay.
UPDATE "outputs" AS o SET "lesson" = jsonb_set(o."lesson", '{lesson,chapters}', (
	SELECT jsonb_agg(jsonb_set(chapter.value, '{parts}', (
		SELECT jsonb_agg(jsonb_set(part.value, '{sections}', (
			SELECT jsonb_agg(jsonb_set(section.value, '{questions}', COALESCE((
				SELECT jsonb_agg(
					question.value || jsonb_build_object('after', jsonb_array_length(section.value->'beats'))
					ORDER BY question.n)
				FROM jsonb_array_elements(section.value->'questions') WITH ORDINALITY AS question(value, n)
			), '[]'::jsonb)) ORDER BY section.n)
			FROM jsonb_array_elements(part.value->'sections') WITH ORDINALITY AS section(value, n)
		)) ORDER BY part.n)
		FROM jsonb_array_elements(chapter.value->'parts') WITH ORDINALITY AS part(value, n)
	)) ORDER BY chapter.n)
	FROM jsonb_array_elements(o."lesson"->'lesson'->'chapters') WITH ORDINALITY AS chapter(value, n)
))
WHERE o."lesson" IS NOT NULL
	AND jsonb_path_exists(o."lesson", '$.lesson.chapters[*].parts[*].sections[*].questions[*] ? (!exists(@.after))');
