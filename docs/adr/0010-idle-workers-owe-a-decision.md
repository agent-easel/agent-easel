# Idle workers owe a decision

A worker used to look at work for as long as its latest report said `working`, even when its turn had
ended and nothing in T3 Code would start another. Only the owner could notice, open the thread and
push it.

AgentEasel now derives the state from what T3 Code already shows. A thread is idle when it runs no
turn, holds no native request and waits for no delegated or background work. An idle worker owes a
decision: `finished`, or `working` with `needsInput: true` in that turn. Without one, AgentEasel sends
the existing Request report after 10 minutes. Two of its requests in a row without a decision raise
the missing-report Problem, and it stops asking. A visit with no report at all still gets that Problem
at once.

Ten minutes, because T3 Code starts the next turn within seconds of the work it holds, while an owner
reading along may answer within minutes. Two requests, because any other wake-up starts a new count, so
the limit only stops a worker that ignores the question. `needsInput` counts for one turn, because the
owner's answer starts the next one; a flag that stayed would hide the worker that stops after it.

The idle time is stored with the observed turn and advances with the regular observation, so it needs
no timer of its own and survives a restart. A request whose thread has moved on is cancelled, because
the new turn may decide by itself.

The rule reaches a worker through the tool definition, the reply to a `working` report and the request
itself. The installed skill stays unchanged: its text is compared exactly, and an outdated copy stops
Runs from starting until the user repairs the installation.

## Considered Options

- **Remind every worker on every turn**: rejected because about one turn in a hundred ends idle
  without a decision, and the other turns would pay for the reminder.
- **Read the worker's last chat message**: rejected because a question in prose is a guess, and
  AgentEasel does not parse T3 chat.
- **Bring back the `waiting` report**: rejected because every question round needed one, sent after
  the question, which pushed the question up and added a second closing message. `needsInput` is
  reported before the question, so the question stays last, and an owner who answers within ten
  minutes needs no report at all.
- **Raise a Problem without asking**: rejected because the worker can usually decide by itself, and
  the owner would do by hand what the request does.
