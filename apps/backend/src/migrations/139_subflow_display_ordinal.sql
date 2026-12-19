-- The marker a Subflow Worker's compact title carries: one Run-wide count over every Subflow
-- invocation of the Run, nested ones included, in creation order. It is fixed when the invocation
-- is created, so retries, restarts and recovery never change it. The per-placement `number` that
-- orders the serial queue is untouched. Existing invocations are numbered in creation order.
ALTER TABLE subflow_invocations ADD COLUMN display_ordinal INTEGER CHECK (display_ordinal IS NULL OR display_ordinal >= 1)
-- statement-breakpoint
UPDATE subflow_invocations SET display_ordinal=(SELECT COUNT(*) FROM subflow_invocations earlier WHERE earlier.run_id=subflow_invocations.run_id AND earlier.rowid<=subflow_invocations.rowid)
-- statement-breakpoint
CREATE UNIQUE INDEX subflow_invocations_display_ordinal ON subflow_invocations(run_id, display_ordinal)
