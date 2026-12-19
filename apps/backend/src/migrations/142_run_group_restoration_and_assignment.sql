-- The Run title revision whose change owes the restoration of compact threads: the capability
-- snapshot showed the Run's T3 environment without thread grouping when the title changed. A title
-- change while grouping was shown clears it, as does a synchronization that finds grouping, so an
-- unfinished header update from before grouping disappeared never restores a thread.
ALTER TABLE runs ADD COLUMN group_restore_revision INTEGER NOT NULL DEFAULT 0 CHECK (group_restore_revision >= 0)
-- statement-breakpoint
-- The Worker was bound while grouping was supported, so it owes its one initial Run group assignment
-- until that assignment reaches T3 Code's dispatch. It survives a restart that drops the queued
-- assignment, and a definite refusal owes it again.
ALTER TABLE run_thread_bindings ADD COLUMN group_assignment_owed INTEGER NOT NULL DEFAULT 0 CHECK (group_assignment_owed IN (0, 1))
