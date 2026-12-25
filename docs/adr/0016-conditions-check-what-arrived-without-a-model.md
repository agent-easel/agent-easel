# Conditions check what arrived, without a model

A Condition used to route only by how many messages had reached it. That bounds a loop, but it cannot
send UI work to one Agent and the rest to another. An author had to add an exit to the sending Agent
or a worker whose only job was to decide.

A Condition rule is now a list of checks joined by all or any. The first rule whose checks match
selects its output, and Otherwise stays last. A check reads one fact about the arriving message:

- its text, which contains any or none of some phrases, or is empty or not;
- the Block that sent it, by any of its exits or by one;
- the text the Condition's Flow started with, which in a Subflow is the message its Block received;
- its arrival number, at least or at most N.

Every check is decided by AgentEasel when it numbers the arrival, in the same transaction, from what is
already recorded. A Condition therefore still costs nothing, never waits and has no new way to fail, and
the same Run read again gives the same answer.

A phrase is literal text, found where a word starts, with case ignored. An author who writes "error"
means "errors" too, and one who writes "ui" does not mean "build". We left regular expressions out:
they are hard to read on the canvas, and one bad pattern could hold up every Run. In scripts written
without spaces, such as Japanese, a phrase is found anywhere.

An existing "from arrival N" rule becomes one check, at least N, with the same id, name and order. Each
Condition routes as before, in saved Flows and in Runs that already started.

We considered asking a model a question at the Condition, and letting Agents report named values for it
to compare. Either can be added later as another kind of check, without changing what a rule is.

## Consequences

Text checks depend on how an Agent words its message. When the sender can choose between exits, checking
the exit is the reliable form.

Readiness reports a rule that arrival numbers alone make unreachable. It cannot say whether two text
checks overlap.

An older client cannot read the checks, so the peer protocol minimum rises. The phone shows a Condition
by its name and reads no checks. An updated phone therefore still opens Runs of an older host, and the
Runs it kept from before the update.

Exported files move to format version 9, and files from earlier versions import with their rules
converted. An import retried after the update is still recognised, because an older file is compared by
the content its receipt recorded.
