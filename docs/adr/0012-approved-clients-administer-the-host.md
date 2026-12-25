# Approved clients administer the host

Installation-wide settings used to belong to the host alone. An approved client saw T3 Code
connection, Run titles and the Diagnostic log as read-only, did not see Devices & access or Chat
control at all, and waited behind a status screen while someone finished First-run setup on the
host. An owner whose AgentEasel runs on a machine without a screen therefore had to reach that
machine to change anything.

An approved client now changes every setting the host can: the T3 Code address and authorization,
First-run setup, Agent reporting, Run titles, the Diagnostic log, the Language model, Discord and
its Access, devices and pairing, remote access itself, and the server's release channel. The server
no longer has a "host only" admission rule for settings, and the UI has one version of each page.

Approval was already the real boundary. An approved client edits Flows and Agents and starts Runs,
which executes code on the host, so withholding settings protected nothing it could not already
reach. Everything still requires an approved credential: a waiting, denied or revoked client is
refused before any operation runs. Saved API keys and bot tokens stay write-only for the host and
clients alike. Sending the stored model key to a changed address still takes the explicit reuse
choice.

Three things stay on the host because they are not settings a client could apply elsewhere:

- T3 Code's consent page opens in the host's browser. T3 returns its answer to a loopback address
  on that machine, and the grant is stored there. A client starts or reopens it.
- The `/mcp` endpoint accepts worker reports from the host's own T3 sessions only.
- The desktop app's own preferences, such as opening at login or notifications, belong to the Mac
  that shows them. A client has its own.

## Consequences

- An approved device can approve, deny and revoke other devices. Losing one means revoking it from
  the host or any other approved device.
- A client that turns remote access off disconnects every client, itself included, and only the
  host can turn it back on. The client confirms first, and the server answers before its listener
  stops.
- A newer client may show these pages against an older server, which refuses the changes with its
  own message. The minimum server protocol stays where it is, so that client can still update the
  server.

## Considered Options

- **A per-device administrator role**: rejected because it would suggest that an approved device
  without the role is contained, while that device can still start Runs on the host.
- **Unlocking pages one at a time**: rejected because every remaining lock keeps the trip to the
  host that this change removes.
