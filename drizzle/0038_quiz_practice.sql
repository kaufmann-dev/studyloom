ALTER TABLE "attempts" ALTER COLUMN "part_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "practice_id" uuid;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "question_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;