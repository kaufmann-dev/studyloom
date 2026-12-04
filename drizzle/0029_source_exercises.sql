CREATE TABLE "source_exercises" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"material_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"exercise_set" text NOT NULL,
	"chapter" text NOT NULL,
	"label" text NOT NULL,
	"chunks" jsonb NOT NULL,
	"solutions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"context" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "source_exercises" ADD CONSTRAINT "source_exercises_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "source_exercise_ordinal_idx" ON "source_exercises" USING btree ("material_id","ordinal");