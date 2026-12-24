# MCP replies leave out what the calling model already holds

Everything a Factory MCP tool returns stays in the calling model's context for the rest of its
session, and so do the tool definitions a harness loads. A worker reads its Block about twice per
visit, and each read used to repeat the Run input, the incoming result and every exit description.

`mcp-replies.ts` trims replies at one place, the MCP `tools/call` boundary. Domain operations and
`factory.runtime` keep complete replies. A Block read is whole until the worker's thread holds the
visit's inputs, which is once a visit has an accepted report, or once the message of a later visit
that kept its context has carried them. After that the reply names what it left out and accepts
`full: true`. A visit with a fresh context starts whole again.

The rule reads only stored Run state. A harness may parse a reply in a script and show its model a
part of it, or compact its context, so what the server once sent is not what the model holds. The
explicit `full` read recovers every such case, and a worker that reports before it reads is told so
by the same field.

The installed skills stay unchanged, because any change to their text marks every reporting
installation as outdated until the user repairs it.

## Considered Options

- **Remember what each session was sent**: rejected because the MCP endpoint is stateless and cannot
  see compaction or what a script discarded.
- **Return less from the domain operations**: rejected because Studio, Chat control and the phone
  read the same operations and need the complete values.
- **Fewer tools that take an action argument**: rejected because each tool's confirmation rules
  would move into one long definition, and installed skills name the current tools.
