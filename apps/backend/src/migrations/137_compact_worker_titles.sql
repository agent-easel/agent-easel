-- Root Worker threads confirmed in their Run group get a compact title. Only launches first sent
-- after this upgrade are eligible: a launch is marked when it is reserved for sending, so launches
-- already sent (reserved, uncertain or acknowledged) and every existing binding stay legacy.
ALTER TABLE operation_intents ADD COLUMN compact_title_eligible INTEGER NOT NULL DEFAULT 0 CHECK (compact_title_eligible IN (0, 1))
-- statement-breakpoint
ALTER TABLE run_thread_bindings ADD COLUMN title_naming TEXT NOT NULL DEFAULT 'legacy' CHECK (title_naming IN ('legacy', 'full', 'compact', 'restored'))
-- statement-breakpoint
-- Whether the pending desired title (title_target) is the compact form.
ALTER TABLE run_thread_bindings ADD COLUMN title_target_compact INTEGER NOT NULL DEFAULT 0 CHECK (title_target_compact IN (0, 1))
