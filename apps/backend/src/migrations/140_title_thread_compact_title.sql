-- A compact rename was dispatched to T3 Code for this Worker thread, so the thread may carry the
-- compact title even though its naming is still 'full'. Only such a thread is restored when
-- grouping support disappears; one whose compact rename never left AgentEasel stays eligible.
ALTER TABLE run_thread_bindings ADD COLUMN title_compact_sent INTEGER NOT NULL DEFAULT 0 CHECK (title_compact_sent IN (0, 1))
-- statement-breakpoint
UPDATE run_thread_bindings SET title_compact_sent=1 WHERE title_target_compact=1 AND (title_inflight_request_id IS NOT NULL OR title_last_dispatched_key=title_request_id)
-- statement-breakpoint
-- The Run's title-generation thread joins its Run group and is renamed like a Worker thread. Its
-- naming and rename state are keyed to its generation and carry the same meaning as the columns of
-- the same names on run_thread_bindings. Generations whose launch was sent before this upgrade stay
-- 'legacy'; a launch first sent afterwards becomes 'full'.
ALTER TABLE run_title_generations ADD COLUMN title_naming TEXT NOT NULL DEFAULT 'legacy' CHECK (title_naming IN ('legacy', 'full', 'compact', 'restored'))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_acknowledged TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_synced_revision INTEGER
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_target TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_target_revision INTEGER
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_request_id TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_inflight_revision INTEGER
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_inflight_request_id TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_sync_state TEXT CHECK (title_sync_state IS NULL OR title_sync_state IN ('pending', 'inflight', 'retired', 'paused'))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_disposition TEXT CHECK (title_disposition IS NULL OR title_disposition IN ('thread-not-found', 'capability-denied', 'superseded', 'unavailable', 'unclassified'))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_blocked_context TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_attempt INTEGER NOT NULL DEFAULT 0
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_not_before TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_last_dispatched_key TEXT
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_rename_revision INTEGER NOT NULL DEFAULT 0 CHECK (title_rename_revision >= 0)
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_target_compact INTEGER NOT NULL DEFAULT 0 CHECK (title_target_compact IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_compact_queued INTEGER NOT NULL DEFAULT 0 CHECK (title_compact_queued IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN title_compact_sent INTEGER NOT NULL DEFAULT 0 CHECK (title_compact_sent IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_title_generations ADD COLUMN group_membership TEXT CHECK (group_membership IS NULL OR group_membership IN ('assigned', 'left'))
