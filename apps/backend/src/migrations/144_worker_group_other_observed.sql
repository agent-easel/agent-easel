-- A non-Run group was observed while the Worker's initial Run group assignment was still in flight.
-- Preserving this flag blocks full-title overwrites when grouping becomes unavailable or after a
-- restart while still allowing a later verified Run group membership read to confirm the join.
-- The monotonic revision prevents a stale positive read started before the observation from
-- clearing a newer observation.
ALTER TABLE run_thread_bindings ADD COLUMN group_other_observed INTEGER NOT NULL DEFAULT 0 CHECK (group_other_observed IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_thread_bindings ADD COLUMN group_other_observed_revision INTEGER NOT NULL DEFAULT 0 CHECK (group_other_observed_revision >= 0)
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN group_other_observed INTEGER NOT NULL DEFAULT 0 CHECK (group_other_observed IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN group_other_observed_revision INTEGER NOT NULL DEFAULT 0 CHECK (group_other_observed_revision >= 0)
