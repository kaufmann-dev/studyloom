-- Lessons, quizzes and study sessions are divided into chapters and their parts (sittings). Every
-- id stays as it was, so answers, attempts, voiced clips and saved positions keep matching.
-- A lesson chapter becomes a chapter with one part holding its sections.
UPDATE "outputs" AS o SET "lesson" = jsonb_set(o."lesson", '{lesson,chapters}', (
	SELECT jsonb_agg(jsonb_build_object(
		'id', chapter.value->'id',
		'title', chapter.value->'title',
		'parts', jsonb_build_array(jsonb_build_object(
			'id', (chapter.value->>'id') || 'p01',
			'title', chapter.value->'title',
			'sections', chapter.value->'sections'))
	) ORDER BY chapter.n)
	FROM jsonb_array_elements(o."lesson"->'lesson'->'chapters') WITH ORDINALITY AS chapter(value, n)
))
WHERE o."lesson" IS NOT NULL AND jsonb_path_exists(o."lesson", '$.lesson.chapters[*].sections');
--> statement-breakpoint
-- Each part of a quiz becomes a chapter of its own, so it is still handed in on its own.
UPDATE "outputs" AS o SET "quiz" = jsonb_build_object(
	'title', o."quiz"->'title',
	'images', COALESCE(o."quiz"->'images', '[]'::jsonb),
	'chapters', (
		SELECT jsonb_agg(jsonb_build_object(
			'id', 'c' || lpad(part.n::text, 2, '0'),
			'title', part.value->'title',
			'parts', jsonb_build_array(part.value)
		) ORDER BY part.n)
		FROM jsonb_array_elements(o."quiz"->'parts') WITH ORDINALITY AS part(value, n)
	)
)
WHERE o."quiz" IS NOT NULL AND jsonb_exists(o."quiz", 'parts');
--> statement-breakpoint
-- A study session becomes one chapter of one part, which is taken in one sitting as before.
UPDATE "outputs" AS o SET "study" = jsonb_set(o."study", '{plan}', jsonb_build_object(
	'title', o."study"->'plan'->'title',
	'intro', o."study"->'plan'->'intro',
	'chapters', jsonb_build_array(jsonb_build_object(
		'title', o."study"->'plan'->'title',
		'parts', jsonb_build_array(jsonb_build_object(
			'title', o."study"->'plan'->'title',
			'segments', o."study"->'plan'->'segments'))))
))
WHERE o."study" IS NOT NULL AND jsonb_path_exists(o."study", '$.plan.segments');
