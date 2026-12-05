# The first reached ending ends the Run; Subflow results are the invoked Flow's endings

A Flow declares its intended outcomes as named endings on its one [Finish block](../../GLOSSARY.md).
The first delivery into an ending that the Run accepts becomes the Run's one [Run result](../../GLOSSARY.md),
closes the handoff gate for good, and stops and settles the Run through the confirmed manual-settlement path, authorized
by the Flow and recorded as `finish` (Reaching an ending). Factory stops every other
branch without asking, cancels their pending work and never returns the Run to Active. A Flow without endings, and a Run
that ends without reaching one, behaves as before.

We chose this because a Run's Settled state only describes execution: a Run that delivered a pull request and one that
gave up looked the same, and an unwired exit ended its branch without saying what that meant. One explicit result per
Run, named by the author, answers "what did this Run produce" for people, the Run views and Agents reading
`factory_get_run`. Stopping the rest at once keeps that answer final; the stop reuses the existing verified-stop
machinery instead of adding a second one.

The same ending model is the future Subflow contract. It replaces the plan recorded on
[#119](https://github.com/agent-easel/agent-easel/issues/119), in which an invoked Flow marked terminal exits as returns, every
marked message returned separately through one Subflow output, and a completion barrier held those returns until all of
the invocation's work, private branches included, had finished. When Subflow is built:

- the Subflow block's exits are exactly the invoked Flow's endings, keyed by ending id, so a rename keeps parent wires
  and a removed ending leaves a broken parent wire that makes the parent not ready;
- the first ending reached ends that invocation and stops only its work, and once those stops are verified Factory
  delivers the ending's name and message through the matching exit with the producing worker's provenance;
- an invocation that finishes its work without reaching an ending closes as **Nothing returned**, sends nothing and
  advances its queue; an ending reached in the parent stops running invocations;
- an invoked Flow needs at least one reachable ending.

No Subflow field is stored by the Finish block delivery.


## Consequences

- Reaching an ending is hard to undo for a Run: its result is immutable, kept through Archive, and its stopped branches
  keep any edits they already made in the shared workspace without rollback.
- A racing delivery into another ending loses at the closed gate and is cancelled, never recorded as a second result.
- A Flow meant to keep its other branches running after one outcome must not wire that outcome to an ending.
- Subflow design and prototypes use ending-based exits; #119's return marks, multiple returns and completion barrier for
  results are no longer the plan.
