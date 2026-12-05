ALTER TABLE "lesson_answers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "lesson_answers" CASCADE;--> statement-breakpoint
ALTER TABLE "attempts" ALTER COLUMN "part_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "attempts" DROP COLUMN "answers";--> statement-breakpoint
ALTER TABLE "attempts" DROP COLUMN "grades";--> statement-breakpoint
ALTER TABLE "attempts" DROP COLUMN "score";--> statement-breakpoint
ALTER TABLE "attempts" DROP COLUMN "max_score";--> statement-breakpoint
ALTER TABLE "attempts" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "jobs" DROP COLUMN "attempt_id";--> statement-breakpoint
ALTER TABLE "jobs" DROP COLUMN "lesson_answer_id";