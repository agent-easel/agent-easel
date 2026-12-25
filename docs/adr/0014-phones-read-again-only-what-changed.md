# Phones read again only what changed

The phone app has no live connection. While a screen is open it asks its server for the same Runs every five seconds, and for an
open Run as well. Nearly every answer equals the one before it. The server's remote listener therefore names each answer, and the
phone asks for it only if it differs:

- **Tagged answers.** A successful JSON answer to a remote read carries a tag made from its bytes. A phone that sends the tag back
  receives `304` and no body, and keeps the value it already holds. The server still builds the answer, so the tag cannot be stale
  and no caller has to say what it changed. Access is checked first: a revoked phone is refused whatever tag it sends.
- **Compressed answers.** An answer of 1 KB or more is compressed for a client that accepts gzip.
- **Kept connections.** Reads share a connection that was checked against the pinned certificate, so a poll repeats no handshake.
  A write opens its own, because repeating it after the server closed a kept connection could perform it twice.
- **The same value means no work.** A screen draws again only for a value that is a different object. An unchanged answer is the
  object the phone already holds, so it causes no drawing and no write to the phone's storage.

The phone stores each offline entry in its own file. An entry is written when its content changed. While it stays the same, only
the time it was read is saved, at most once a minute.

We chose this because a phone showing 210 Runs received 219 KB every five seconds, about 2.6 MB a minute, parsed it on the thread
that draws the screen and compared all of it before writing it to storage again. It now receives about 2 KB a minute.

Local listeners stay as they were: the desktop window has a live connection and does not poll.

We considered giving phones the desktop's live connection. It would also deliver changes sooner, but the phone would need a
WebSocket that honours the pinned certificate on both platforms, and reconnection after every pause in the background. A poll that
costs almost nothing removes the reason to build that now.
