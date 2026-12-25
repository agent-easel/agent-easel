# AgentEasel Glossary

AgentEasel is the only product name (never "Factory" or "T3 Factory"; write "T3 Code" in full, never bare "T3"). The word `factory` survives only in legacy identifiers (`factory-runtime`, `factory_*`, `factory-*`, `FACTORY_*`, `factory://`, `persist:factory-ui`, `factory-source`, `factoryVersion`).

## Canonical terms & semantic boundaries

- **Project**: A local repository clone represented by a T3 Code project. Independent clones are distinct Projects even with the same remote.
- **Owning Project**: The single Project a Flow or Agent belongs to (stored on identity, not revisions; `null` = Global). _Avoid_: scope, assignment, local, shared.
- **Flow**: User-defined graph of blocks and exits. Incomplete drafts may be saved; readiness is a separate Start gate.
- **Agent**: Reusable prompt + optional execution settings + exits. Global Agents may carry per-Project execution overrides inside revisions.
- **Run**: One execution instance (`EASEL-N` in UI/search; `#N` stays issue/PR notation). Freezes root Flow + referenced Agent revisions at Start; later edits/removals never rewrite history.
- **Block / Worker**: One step in a Run; reuses its T3 Code thread across revisits. Reports identify their Block by AgentEasel's Block id, never model-supplied guesses.
- **Notification Block**: A Block without a worker: the desktop app shows the message its author wrote in the Flow as a macOS notification, and the Run goes on with the arriving message unchanged. Distinct from the app's own alerts for Needs input, Problem and finished Runs. _Avoid_: Alert Block.
- **Condition Block**: A Block without a worker that sends each arriving message to the output of its first matching rule, or to Otherwise. A rule joins checks of the message, its source Block, the Flow input or its arrival number. _Avoid_: threshold, filter.
- **Ending / Run result**: First reached Finish ending ends the Run (`finish` settlement) and records at most one immutable Run result. _Avoid_: End block.
- **Settled / Archived**: Automatic settlement may reopen on a late report; manual settlement and Archive never reopen. Archive interrupts workers once without confirming termination or undoing edits. _Avoid_: Stop Run.
- **Needs input / Problem**: Attention states on a Run. Never claim a silent worker is "waiting for your reply" (AgentEasel does not parse T3 chat); a worker says that itself with `needsInput` on a `working` report, which raises no attention. _Avoid_: Inbox.
- **Request report**: One extra turn that asks an idle worker to report a result, continue, or say it needs the user. The owner can request it; AgentEasel requests it after 10 idle minutes, at most twice in a row.
- **Step strip**: The compact A-to-Z dot map of a Run's top-level steps on a desktop sidebar Run row, with a step label. It is not the phone's Progress timeline of visits. _Avoid_: progress bar, stepper.
- **Inbox**: The phone app's home tab, which groups Runs into Needs you (pending Needs input or Problem), Working (Active) and New results (a Run result the phone has not seen yet). It is a screen name, never a Run state: the state stays Needs input.
- **Trigger / Ready label**: Read-only `gh` poller starting Runs from matching issues. `factory:ready` marks an issue for Trigger admission; workers own tracker claims (`factory:in-progress`), AgentEasel never writes GitHub comments/state except ready-label admission.
- **Originating thread**: The T3 or Discord thread where a Run started; reporting location is not execution ownership.
- **Authorization context**: Exact credential/target context recorded for delivery resolution; not proof of execution readiness.
- **Lane**: Per-Run in-memory mutation serializer, not a persistence guarantee.
- **Diagnostic log**: Opt-in host-local redacted setup/integration log (auto-off after 24 h). _Avoid_: debug log, telemetry.

## Retired concepts (historical stored data only)

- **Run coordinator / Run conversation**: Replaced by Run-owned per-Block worker threads; never reintroduce.
- **Conversation waiting**: Replaced by Wait blocks and native thread attention.
- **Run closure**: Replaced by Settled and Archived states.
