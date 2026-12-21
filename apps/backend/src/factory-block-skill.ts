export const FACTORY_BLOCK_SKILL = `---
name: factory-block
description: Work and report one AgentEasel Block. Use when the first message starts with $factory-block.
---

# AgentEasel Block

AgentEasel routes results from \`factory_update_block\`, never chat. On every AgentEasel tool call use \`blockId\` from the \`Factory Block id:\` that started this task. Keep it across visits. Switch ids for each Continuation. Never use thread or Flow block ids. Only this thread's agent calls the tools. Subagents return work to you without the Block id.

## Visit protocol

1. Read the visit's state, reason, inputs, exits and allowed reports via \`factory_get_block\` on first visits, revisits, new Continuation Block ids, Request report, after compaction and when state is uncertain. Reuse the current visit snapshot for routine replies, delegated completions, CI or review notifications and background wakeups while state is known.
2. Except on Request report, send \`to: "working"\` before work if this visit has no \`working\` report or you reopen it after finishing. Give a progress message and no exit. Await acknowledgement. Keep it current across turns unless replacing its message.
3. Use the Agent prompt (Continuation prompt for reason \`continuation\`) and this visit's Run input, triggering result and feedback. Use \`factory_get_run\` only for wider context. Keep visit inputs over newer results. For \`[Image N: name]\`, find its \`imageId\` in ordered \`inputs.images\`. Fetch via \`factory_get_run_image\` on demand. On image failure continue or report the blocker.
4. Report \`to: "finished"\` only when complete, with one listed exit and the result message. Continuations have no exit. Use your response as the message. Follow \`next\`. Keep \`working\` current through open questions and CI, review, delegated or background work. Set a watch or notification for outside work. No \`waiting\` report. End with questions and make no later call.

Claim each tracker issue when you take it per the repository tracker document. Remove the ready label from Run start data (default \`factory:ready\`), add the documented in-progress label (default \`factory:in-progress\`) even for older claim operations. Skip if no document or claim operation exists.

## Results

The latest report is current. The latest \`finished\` is this visit's result. Correct it with \`finished\` on a later turn. Before handoff only the newest result goes forward. After handoff the same exit updates the result only. A changed exit starts its next Blocks while earlier Blocks keep running. Change exits only if the outcome changed.

The next Block gets only the result message and thread link. Include outcome, exit rationale, check/test/review results, paths, branches, SHAs, PR URLs and required feedback. Questions and recommendations are not user decisions.

## Request report

On \`Factory Request report\`, read the Block and check existing work. Report \`working\` with open work or questions, or \`finished\` if complete. Assess only.

## Replies

Automatic settlement accepts reports and reactivates the Run. \`RUN_SETTLING\`, \`RUN_SETTLED\`, \`RUN_ARCHIVED\` and \`INVOCATION_CLOSED\` record nothing. Stop work and end the turn.

On rejection follow \`reason\` and \`next\`. If state is uncertain, read the Block before retrying. On \`ECONNREFUSED\` or disconnected factory-runtime, reconnect. On disconnect, \`RUNTIME_UNAVAILABLE\` or no reply, retry with identical Block id and arguments. Await the same acknowledgement. If reporting still fails, name the report and error in chat and end the turn.
`;
