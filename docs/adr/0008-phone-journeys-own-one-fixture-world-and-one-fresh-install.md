# Phone journeys own one fixture world and one fresh install

Phone journeys run in one worker, because each platform has one simulator or emulator. A worker
fixture outlives the file that asked for it, so every journey file on a platform shares the same
host and the same installed phone app. Both carry state one file changes for another: the host holds
the Runs its fixtures seeded and the reports a journey made against them, and the phone keeps its
pairing, its credentials and the Runs it has viewed, which is what removes a settled Run from the
Inbox. Journeys that read that state then pass one file at a time and fail in the one combined
invocation CI runs, where an earlier file has already consumed it.

So a journey file that changes seeded server state owns a fixture world of its own, and every phone
test starts from a freshly installed, unpaired phone. A world is one disposable AgentEasel server
with its own seeded Runs, so a file that settles a Run settles only its own copy, and a reinstall
returns the phone to the state its own fixture paired it in. Files that only pair, disconnect and
read share one world. The state that leaks is what these two rules remove; a journey that needs a
Run in a particular state asks its own world for it instead of inheriting one.

## Considered Options

- **One world for every phone file**: rejected because the leak is the design. A file that reports a
  result for a seeded Run leaves that Run settled for every later file, and a second report on the
  same Run fails; a file that opens a Run with a result leaves that Run dropped from the Inbox, so a
  later journey can no longer open it there.
- **One world per test**: rejected as cost without a decision to gain. Seeding a world boots a
  server and its Runs, and no journey needs a host that no earlier test has touched — only one that
  no other *file* has changed.
- **A reset on the shared world**: rejected because resetting seeded Runs means deleting and
  re-seeding them under new identities, so each journey would have to name the state it wants
  anyway. Naming it is exactly what an owned world does.
- **Navigating around the leaked state**: a journey can reach a settled Run through the Runs tab,
  which lists every Run regardless of what was viewed. Rejected as the fix: it hides the premise
  failure of one file reading another's Runs, and it does nothing for a journey whose premise is a
  Run in a state another file changed.
