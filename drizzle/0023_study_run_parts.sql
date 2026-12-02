DROP INDEX "study_runs_output_idx";--> statement-breakpoint
ALTER TABLE "study_runs" ADD COLUMN "part_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "study_runs_output_idx" ON "study_runs" USING btree ("output_id","part_index");