export const AGENTEASEL_RUN_REVIEW_SKILL = `---
name: agenteasel-run-review
description: Review an AgentEasel Run with worker evidence and earlier Runs, then fix and verify when the user asks. Use only when the user invokes agenteasel-run-review by name.
disable-model-invocation: true
---

# AgentEasel Run review

Review a Run from AgentEasel's stored records and T3 worker sessions when they are available. A **fix** changes repository code, Flow or Agent definitions, or Triggers only after the user explicitly authorizes it in this conversation.

\`EASEL-N\` conventions and read-only Run tools are documented in the \`agenteasel-runs\` skill. The \`factory_*\` tools come from the \`factory-runtime\` MCP server. When they are missing, tell the user to install or repair Agent reporting from AgentEasel Settings and start a fresh session, then stop.

Owner review uses \`factory_read_run\` and \`factory_list_runs\`, not worker-only tools such as \`factory_get_run\`, \`factory_get_block\` or \`factory_update_block\` (those require the worker's Block id).

## Evidence rules

Separate **facts** (stored fields, tool replies, transcript quotes) from **hypotheses** (inferences). Mark anything you could not load as **missing evidence** and say what would confirm it.

| Source | What it gives | Limits |
|--------|----------------|--------|
| \`factory_read_run\` | Lifecycle, blocks, problems, \`latestResults\`, waits, humans, PRs | Long text is truncated; lists are paged; host-local, no live T3 |
| Block \`threadId\` / \`threadLink\` on \`factory_read_run\` | Worker session identity and UI link when AgentEasel stored one | \`null\` when no thread was bound, the Run was stopped early, or history was not retained |
| \`t3_thread_read\` | Worker transcript when T3 is reachable and reporting allows reads | Needs \`threadId\` from the Run; unavailable when T3 is offline or reads are disabled |
| \`t3_thread_search\` | Discover a thread when only a topic or Run title is known | May return several matches; cite the Run's \`threadId\` when you pick one |

When \`threadLink\` and \`threadId\` are both null for a block that should have worked, state that **worker session history is missing** and stay read-only unless the user only asked for a repo or Flow fix from other evidence.

## Asking

Ask with the session's native question tool when one is available, and keep a free-text answer possible. Without a native tool, ask in chat with numbered choices. Work with the current provider and mode.

## Steps

Skip collection when the user already named an unambiguous Run (\`EASEL-N\`) or Project plus Flow. A read-only review can end after step 3; steps 4–5 run only when the user asks to fix something.

1. **Resolve the Run.** Read \`EASEL-N\` with \`factory_read_run({run:"EASEL-N"})\`, or find it with \`factory_list_runs\` filtered by \`projectId\`, a narrow \`query\` (Flow name or title words), and \`lifecycle\` including \`archived\` when the Run may be old. Page through \`factory_read_run\` when lists exceed one page. Done when one Run is selected.
2. **Read evidence.** From the reply, report: lifecycle and outcome (or where it is stuck), each open Problem or needs-input item with \`blockRef\`, \`latestResults\` (exit, held handoffs, truncated result text), and each agent block's \`threadLink\` / \`threadId\`. When a \`threadId\` is present and T3 read tools work, call \`t3_thread_read\` for the worker thread and cite short quotes for failures or surprising behaviour. Done when the evidence section is written.
3. **Compare earlier Runs (when relevant).** With the same \`projectId\`, call \`factory_list_runs\` filtered to the Run's Flow name in \`query\` (do not search failure-theme words: \`factory_list_runs\` \`query\` matches only the Run title, Project name or path, and Flow name, not Problem diagnostics). Include \`lifecycle\` with \`archived\` when older Runs may have been archived. Pick one or two earlier rows from that list (newest first), read each with \`factory_read_run\`, and compare stored Problems and \`latestResults\`: repeated Problem kinds, same \`blockRef\`, or the same truncated message prefix. Call out a **recurring pattern** only when two or more Runs share it; otherwise say comparison was inconclusive. Done when comparison is reported or honestly skipped.
4. **Fix (only when authorized).** The user must explicitly ask to fix and confirm scope (repository checkout only, Flow/Agent authoring, or both). Do not call authoring tools or edit the repo without that authorization.
   - **Repository:** use the Project \`repositoryPath\` from the Run; prefer \`t3_worktree_status\` for the active checkout. Make a focused diff; run the target repository's documented verification (for example \`AGENTS.md\`, \`CONTRIBUTING.md\`, or \`package.json\` scripts) and report each command and result, or **missing evidence** when no applicable check exists.
   - **Flow or Agent:** follow the \`factory-configure\` skill's confirm-then-save pattern (\`factory_get_flow\` / \`factory_get_agent\`, plan, user confirmation, \`factory_save_*\`, \`factory_check_flow\`).
   - **Never** use worker Block tools to mutate the Run under review.

   Done when every authorized change is attempted or declined with a reason.
5. **Verify and report.** List what changed, every verification command and its result, and what remains untested. For a fix tied to a PR, use \`pull_request_read\` / \`ci_logs\` when available. End with open risks and missing evidence.

## Playbooks (acceptance scenarios)

**Recurring problem:** After step 3, name the shared Problem or block signature across Runs (for example the same \`blockRef\` and Problem detail). If only one Run exists, say the pattern is not established yet.

**Fix informed by an earlier session:** Use \`latestResults\` and, when available, \`t3_thread_read\` from an earlier block visit to justify the change. Report the verification you ran after the fix.

**Missing session history:** When \`threadId\` and \`threadLink\` are null for the failing worker, or T3 read fails, state that transcripts are unavailable, rely on stored truncation and Flow/repo fixes only with user authorization, and do not invent session content.
`;
