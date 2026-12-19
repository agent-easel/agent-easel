-- Each change of a worker binding's desired title gets its own rename revision, and its rename
-- request id is derived from that revision instead of the Run title revision, which is retired.
-- Existing bindings continue after the highest revision they recorded, so a saved pending or
-- in-flight rename keeps its revision and request id across the upgrade.
ALTER TABLE run_thread_bindings ADD COLUMN title_rename_revision INTEGER NOT NULL DEFAULT 0 CHECK (title_rename_revision >= 0)
-- statement-breakpoint
UPDATE run_thread_bindings
SET title_rename_revision = MAX(
  COALESCE(title_synced_revision, 0),
  COALESCE(title_target_revision, 0),
  COALESCE(title_inflight_revision, 0)
)
WHERE role = 'worker'
-- statement-breakpoint
ALTER TABLE runs DROP COLUMN title_revision
