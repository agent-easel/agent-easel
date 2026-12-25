-- Every read of one Run finds its rows by Run; these had no index and read the whole table.
CREATE INDEX runtime_reports_run ON runtime_reports(run_id)
-- statement-breakpoint
CREATE INDEX working_reports_execution ON working_reports(run_id,block_id,execution_id)
-- statement-breakpoint
CREATE INDEX run_activations_block ON run_activations(run_id,block_id)
-- statement-breakpoint
CREATE INDEX operation_intents_report ON operation_intents(report_id) WHERE report_id IS NOT NULL
-- statement-breakpoint
CREATE INDEX run_attention_open ON run_attention(run_id) WHERE settled_at IS NULL
