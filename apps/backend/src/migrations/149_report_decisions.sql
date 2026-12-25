-- A working report can say that only the user can unblock the worker. It is a decision for the turn
-- that reported it, so earlier reports keep 0.
ALTER TABLE working_reports ADD COLUMN needs_input INTEGER NOT NULL DEFAULT 0 CHECK (needs_input IN (0, 1))
-- statement-breakpoint
-- Since when this completed turn has left its worker thread idle without a decision. It survives
-- restarts; AgentEasel's own Request reports are the 'request-report' recoveries with an attempt.
ALTER TABLE run_executions ADD COLUMN idle_since TEXT
