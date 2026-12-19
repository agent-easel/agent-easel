-- Every Run title change owes its Run group a synchronization: a header update while grouping is
-- supported, or the restoration of compact threads once it disappeared. The owed revision is
-- recorded in the transaction that changes the title and is settled only by a completed
-- synchronization of that revision, so a restart in between still synchronizes the group.
ALTER TABLE runs ADD COLUMN group_title_revision INTEGER NOT NULL DEFAULT 0 CHECK (group_title_revision >= 0)
-- statement-breakpoint
ALTER TABLE runs ADD COLUMN group_synced_title_revision INTEGER NOT NULL DEFAULT 0 CHECK (group_synced_title_revision >= 0)
-- statement-breakpoint
-- The thread's one initial Run group assignment reached T3 Code's dispatch. It is never sent again,
-- also when its receipt was lost: a later read that finds the thread outside the Run group records
-- that the user moved it.
ALTER TABLE run_thread_bindings ADD COLUMN group_assignment_sent INTEGER NOT NULL DEFAULT 0 CHECK (group_assignment_sent IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN group_assignment_sent INTEGER NOT NULL DEFAULT 0 CHECK (group_assignment_sent IN (0, 1))
