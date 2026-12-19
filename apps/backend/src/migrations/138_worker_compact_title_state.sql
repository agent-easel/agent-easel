-- Membership in the Run group was confirmed while a full-title rename was still unacknowledged:
-- the compact rename follows once that rename resolves, so the visible full title keeps following
-- the Run title until the compact title is acknowledged.
ALTER TABLE run_thread_bindings ADD COLUMN title_compact_queued INTEGER NOT NULL DEFAULT 0 CHECK (title_compact_queued IN (0, 1))
-- statement-breakpoint
-- The Run group of an eligible Worker thread: 'assigned' once T3 Code received the assignment or a
-- read found the thread in it, 'left' once a later read found that the user moved it out. A thread
-- that left keeps its title and location: AgentEasel neither renames nor regroups it again.
ALTER TABLE run_thread_bindings ADD COLUMN group_membership TEXT CHECK (group_membership IS NULL OR group_membership IN ('assigned', 'left'))
