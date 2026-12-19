export const AGENTEASEL_RUNS_SKILL = `---
name: agenteasel-runs
description: Explains that EASEL-N (for example EASEL-18) is an AgentEasel Run and how to read it. Use when a message mentions EASEL-N.
---

# AgentEasel Runs

\`EASEL-N\` is the number of an AgentEasel Run, not a GitHub issue or pull request.

- Read a Run with \`factory_read_run({"run":"EASEL-N"})\`.
- A worker reads its own Run with \`factory_get_run({blockId})\`.
- \`factory_list_runs\` finds Runs by words in the Run title, Project name, workspace path or Flow name.
- Present a returned Run \`link.label\` as a Markdown link to \`link.url\`, retaining its readable \`EASEL-N\` reference. Use the URL unchanged: it opens that exact Run for inspection, not an action. Lookup links are on \`run.link\`, list rows on \`runs[].link\`, and worker reads on \`link\`. If metadata is unavailable, keep the readable reference instead of inventing a URL.
- For a Block your worker inspects with \`factory_get_block({blockId})\`, present its returned \`link.label\` and unchanged \`link.url\` the same way. It opens the recorded Block in its exact Run and Subflow invocation, even after the current Flow changes; retain the readable Run and Block reference if links are unavailable.
- A bare \`#18\` is a GitHub issue unless the conversation is clearly about Runs.
- Write Runs as \`EASEL-N\` and GitHub issues as \`owner/repo#N\` or \`GH-N\`, in commits, replies and titles.
- The \`factory_*\` tools come from the \`factory-runtime\` MCP server. When they are missing, say so instead of guessing a Run's state.
`;
