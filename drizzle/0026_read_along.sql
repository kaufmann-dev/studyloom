-- Audio summaries are read along sentence by sentence, which needs the time ElevenLabs spoke each
-- sentence. Summaries and audio jobs from before carry no such times and are removed; their files
-- go at the next start (removeOrphanFiles).
DELETE FROM "outputs" WHERE "kind" = 'audio';
--> statement-breakpoint
DELETE FROM "jobs" WHERE "kind" = 'audio';
