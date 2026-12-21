-- The existing enabled constraint belongs to the T3 selection. Preserve it and
-- its model intact when switching to a shared Language model without a Worker.
ALTER TABLE run_title_settings ADD COLUMN mode TEXT NOT NULL DEFAULT 't3' CHECK (mode IN ('t3', 'direct'))
-- statement-breakpoint
ALTER TABLE run_title_settings ADD COLUMN direct_enabled INTEGER NOT NULL DEFAULT 0 CHECK (direct_enabled IN (0,1))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN direct_revision INTEGER
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN direct_prompt TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN direct_sent_at TEXT
