# Agent instructions

- Run `pnpm check:static` and affected tests before handback; `pnpm check` before pushing (never `--no-verify`). Fix root causes; do not suppress lint, type, or fallow findings.
- Keep one current implementation: update callers and remove superseded code/tests in the same change.
- Preserve stored user data: schema changes use a new `NNN_description.sql` migration + `pnpm --filter @agent-easel/backend schema:update`; never reset data on upgrade failure or edit released migrations.
- Treat `packages/contracts`, `packages/domain-validation`, `apps/`, and existing tests as the source of truth.
- Commit with the configured Git identity, never as an agent, and without `Co-Authored-By` trailers. Commit messages and PR descriptions may name the agent or model used. For squash merges, supply an explicitly validated commit title and body using a permitted operation that supports both and an exact-HEAD guard; otherwise report the missing capability before merging.
