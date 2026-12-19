-- Whether the last connection check that found T3 Code ready in this authorization context saw
-- native thread grouping; NULL before any such check. A loss that check confirmed still counts for a
-- Run title change while T3 Code is unavailable or not ready, also after a restart.
ALTER TABLE t3_authorization_contexts ADD COLUMN last_ready_thread_groups INTEGER CHECK (last_ready_thread_groups IN (0, 1))
