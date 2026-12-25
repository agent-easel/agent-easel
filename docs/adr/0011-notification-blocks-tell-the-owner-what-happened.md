# Notification Blocks tell the owner what happened

A Flow author wants to hear that a Run reached a certain point without stopping it there. A Human
step stops the branch, and the desktop app's own alerts cover only Needs input, Problem and finished
Runs. A Notification Block holds one message, written in the Flow. When a Run reaches it, the desktop
app shows that message as a macOS notification, and the arriving message goes on unchanged.

The backend records that the Block sent its message and forwards the arrival in the same transaction,
the way a Continuation forwards messages after its prompt. A Run therefore never waits for a desktop
app, and a recovery cannot send a message twice. A message that passed through unchanged is read
where it began, which can be a worker's result, a person's answer or a Subflow's result.

The Run list feed carries the latest message of each Notification Block with its server time, and the
desktop app keeps one time mark per server for the messages it has accounted for. Observing a server
for the first time accounts for everything it already sent, so connecting never replays history.
Inside a Subflow, the message opens the Subflow Block on the Run's own Flow, because that is the graph
a client can open.

The app treats these messages unlike its own alerts in four ways:

- They show while an AgentEasel window is focused. The author asked for them, and the Run list does
  not say what they say.
- They are never withdrawn, because what happened stays true after the Run moves on.
- They always show the author's text. Show Run details only adds which Run sent it.
- They do not count towards the Dock badge, because nothing waits for the owner.

The Notifications switch and macOS permission govern them, and a Snoozed Run stays quiet. A message
that could not show for one of these reasons is not shown later; only one that waits for the
permission prompt is.

## Consequences

An older client cannot draw the Block, so the peer protocol minimum rises with it, as it did for Join
and Finish. The phone app draws the Block and does not notify. A loop needs a worker or a Human step
in it, since a Notification forwards at once and a loop of only forwarding Blocks would never end.
