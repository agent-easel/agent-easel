ALTER TABLE run_executions ADD COLUMN failure_settled_by_report INTEGER NOT NULL DEFAULT 0 CHECK (failure_settled_by_report IN (0, 1))
-- statement-breakpoint
UPDATE run_executions AS e SET failure_settled_by_report=1
WHERE e.engine_status='failed' AND EXISTS (
  SELECT 1 FROM run_attention a
  WHERE a.run_id=e.run_id AND a.block_id=e.block_id AND a.execution_id=e.execution_id
    AND a.kind='execution-failed' AND a.settlement_reason='report-accepted'
)
