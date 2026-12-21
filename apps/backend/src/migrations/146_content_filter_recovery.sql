-- Persist the classified failure reason on failed executions so T3 Code activity is read only once
-- per failed run and survives restarts.
ALTER TABLE run_executions ADD COLUMN failure_reason TEXT CHECK (failure_reason IS NULL OR failure_reason IN ('content-filter', 'other'))
-- statement-breakpoint
-- Extend report_recoveries to also track durable automatic content-filter continue attempts,
-- bounded per activation with a scheduled delay and cancellation record.
ALTER TABLE report_recoveries ADD COLUMN kind TEXT NOT NULL DEFAULT 'request-report' CHECK (kind IN ('request-report', 'content-filter'))
-- statement-breakpoint
ALTER TABLE report_recoveries ADD COLUMN activation_id TEXT REFERENCES run_activations(id)
-- statement-breakpoint
ALTER TABLE report_recoveries ADD COLUMN attempt INTEGER CHECK (attempt IS NULL OR attempt >= 1)
-- statement-breakpoint
ALTER TABLE report_recoveries ADD COLUMN not_before TEXT
-- statement-breakpoint
ALTER TABLE report_recoveries ADD COLUMN cancelled_at TEXT
-- statement-breakpoint
ALTER TABLE report_recoveries ADD COLUMN cancel_reason TEXT
-- statement-breakpoint
CREATE INDEX report_recoveries_activation_kind ON report_recoveries(run_id, block_id, activation_id, kind) WHERE activation_id IS NOT NULL
-- statement-breakpoint
-- Retain the attention reason on Chat Control notice matters so content-filter execution failures
-- render their specific reason alongside the Run UI.
ALTER TABLE chat_report_matters ADD COLUMN message TEXT
