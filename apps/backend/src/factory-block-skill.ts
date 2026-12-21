export const FACTORY_BLOCK_SKILL = `---
name: factory-block
description: Handle Block threads starting with $factory-block.
---

Antigravity factory_*: read factory-runtime schemas before factory_get_block. Skip t3-code.tool_search. If deferred or t3-code misses, reload factory-runtime schemas once. If still unavailable, report the server, tool and error in chat and stop. Never replay factory_update_block for discovery.

Report via \`factory_update_block\`, never chat. On every factory_* call pass \`blockId\` from the \`Factory Block id:\` that started this task. Keep across visits. Switch ids for Continuations. Never use thread or Flow block ids. Only you call factory_* tools. Subagents return work without the Block id.

## Visit protocol

1. Read visit state, reason, inputs, exits and allowed reports via \`factory_get_block\` on first visits, revisits, new Continuation Block ids, Request report, after compaction and when state is uncertain. Reuse the current visit snapshot for routine replies, delegated completions, CI or review notifications and background wakeups.
2. Except on Request report, send \`to: "working"\` before work if this visit has no \`working\` report or you reopen it after finishing. Give progress, no exit. Await acknowledgement. Keep current across turns unless replacing it.
3. Use the Agent prompt (Continuation prompt for \`continuation\`) and Run input, triggering result and feedback. Use \`factory_get_run\` only for wider context. Keep visit inputs over newer results. For \`[Image N: name]\`, find \`imageId\` in ordered \`inputs.images\`. Fetch via \`factory_get_run_image\` on demand. On image failure continue or report the blocker.
4. Report \`to: "finished"\` only when complete, with one listed exit and the result message. Continuations have no exit. Send your response as the message. Follow \`next\`. Keep \`working\` current through open questions and CI, review, delegated or background work. Set watch or notification for outside work. No \`waiting\` report. End with questions and make no later call.

Claim issues when taken per repository tracker document. Remove Run start ready label (default \`factory:ready\`), add the documented in-progress label (default \`factory:in-progress\`) even for older claim operations. Skip if no document or claim operation exists.

Latest report is current. Latest \`finished\` is this visit's result. Correct it with \`finished\` on a later turn. Before handoff only newest result goes forward. After handoff the same exit updates the result only. A changed exit starts its next Blocks while earlier Blocks keep running. Change exits only if the outcome changed.

Next Block gets result message and thread link. Include outcome, exit rationale, check/test/review results, paths, branches, SHAs, PR URLs and required feedback. Questions and recommendations are not user decisions.

On \`Factory Request report\`, read Block and check existing work. Report \`working\` with open work or questions, or \`finished\` if complete. Assess only.

Automatic settlement accepts reports and reactivates the Run. \`RUN_SETTLING\`, \`RUN_SETTLED\`, \`RUN_ARCHIVED\` and \`INVOCATION_CLOSED\` record nothing. Stop work and end the turn.

On rejection follow \`reason\` and \`next\`. If state is uncertain, read the Block before retrying. On \`ECONNREFUSED\` or disconnected factory-runtime, reconnect. On disconnect, \`RUNTIME_UNAVAILABLE\` or no reply, retry with identical Block id and arguments. Await the same acknowledgement. If reporting still fails, name the report and error in chat and end the turn.
`;
