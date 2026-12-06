-- The one-off rewrite of explanations (0035) has run; its jobs have no worker any more.
DELETE FROM "jobs" WHERE "kind" = 'explain';
