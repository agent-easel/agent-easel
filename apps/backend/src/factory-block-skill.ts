/**
 * The Worker skill installed beside each harness configuration. Readiness compares installed
 * copies with this exact text, so any edit makes every installed copy outdated until Repair.
 */
export const FACTORY_BLOCK_SKILL = `---
name: factory-block
description: Work and report one AgentEasel Block. Use when the first message starts with $factory-block.
---

# AgentEasel Block

AgentEasel routes results from \`factory_update_block\`, never chat. On every AgentEasel tool call use \`blockId\` from the \`Factory Block id:\` line that started this task. Keep it across visits. Switch ids for each Continuation. Never use thread or Flow block ids. Only this thread's agent calls the tools. Subagents return work to you without the Block id.

## Every turn

1. Call \`factory_get_block\` first on every turn, including revisits, user replies after a result, outside-work notifications and Request report. Read the visit's state, reason, inputs, exits and allowed reports.
2. Except on Request report, report each visit before working and again before reopening a finished task. Send \`to: "working"\` with a progress message and no exit. Wait for acknowledgement. Keep it current across turns unless replacing its message.
3. Use the Agent prompt (Continuation prompt for reason \`continuation\`) and this visit's Run input, triggering result and feedback. Use \`factory_get_run\` only for wider context. Keep visit inputs even when other results are newer. For \`[Image N: name]\`, look up its \`imageId\` in ordered \`inputs.images\` and fetch it with \`factory_get_run_image\` on demand. On image failure continue or report the blocker.
4. Report \`to: "finished"\` only when complete, with one listed exit and the result message. Continuations have no exit. Finish with your response as the message. Follow \`next\`. While questions or CI, review, delegated or background work remain open, keep \`working\` current. Set a watch or notification for outside work. There is no \`waiting\` report. End with any questions as your final message and make no later call that turn.

Claim each tracker issue when you take it using the repository tracker document. Remove the ready label from Run start data (default \`factory:ready\`) and add the documented in-progress label (default \`factory:in-progress\`), even if the operation predates this rule. Skip if no document or claim operation exists.

## Results

The latest report is current. The latest \`finished\` is this visit's result. To correct it, submit \`finished\` again on a later turn. Before handoff only the newest result goes forward. After handoff the same exit updates the result only. A changed exit starts its next Blocks while earlier Blocks keep running. Change the exit only if the outcome changed.

The next Block gets only the result message and thread link. Include the outcome, exit rationale, check/test/review results, paths, branches, SHAs and PR URLs. Include required feedback. Questions and recommendations are not user decisions.

## Request report

On \`Factory Request report\`, read the Block and check existing work (e.g. CI or PR). Report \`working\` with open work or questions, or \`finished\` if complete. Assess only.

## Replies

Automatic settlement accepts reports and reactivates the Run. \`RUN_SETTLING\`, \`RUN_SETTLED\`, \`RUN_ARCHIVED\` and \`INVOCATION_CLOSED\` record nothing. Stop work and end the turn.

For rejections read \`reason\` and follow \`next\` to correct the call. On \`ECONNREFUSED\` or disconnected factory-runtime, reconnect. On disconnect, \`RUNTIME_UNAVAILABLE\` or no reply, retry with identical Block id and arguments. An identical report returns the same acknowledgement. Wait for it. If reporting still fails, name the report and error in chat and end the turn.
`;
