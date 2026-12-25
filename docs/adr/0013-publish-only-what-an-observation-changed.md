# Publish only what an observation changed

AgentEasel reads T3 Code every few seconds for as long as it runs: the connection, its Projects and the worker threads of every
unarchived Run. Most of those reads find everything as it was. An observation is therefore recorded and published by what it
moved:

- **Facts.** A status, report, Problem, title or availability that differs from the record is written and published as before.
- **Times only.** The observation times are written in one statement, and only the views that show them read again: an open Run
  for its workers, the composer's catalog for Projects. Run navigation and the server's own listeners stay idle.
- **Nothing.** An observation that recorded nothing publishes nothing.

Writers leave rows that already hold their values untouched, so SQLite's own count of changed rows decides between the first two.
No caller states what it changed, so a new recorded fact cannot be forgotten.

One value changes with time alone. A worker becomes overdue three hours after its last report, with no record changing, so each
sweep publishes the Runs that became overdue since the sweep before it.

The Runs of one sweep phase start together and share one check of T3 Code's contract. It is made when the first of them needs
it, so work that asks T3 Code nothing makes none. Work outside a sweep makes its own check, as before. The Project listing runs
under the connection's own check, which has the same interval, and waits for one that is under way.

We chose this because an idle app with 210 Runs and two waiting workers published every unchanged observation. Every open window
then read all of navigation again, and each Run's pass read whole tables that had no index by Run. That work kept the desktop
app's server at 4% to 7% of a processor core with no user action on a developer machine, and it grew with the Runs in progress.
It now stays near 1%.

The cost is that a writer which rewrites an equal value makes its observation look like a change. That is safe, since a view then
only reads once more than it needs to, but it brings the old cost back. Tests count the contract checks of a sweep, hold each hint
to the views it reaches, and require a sweep that finds an idle worker as it was to cost open navigation no read. Processor use is
measured by hand and recorded in the pull request; no automated check asserts it.

We considered comparing each subscriber's next state with its last one and sending only differences. Subscribers already do that,
and it saves the message but not the reads that produce the state.
