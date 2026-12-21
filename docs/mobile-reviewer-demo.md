# Disposable phone review

Publishers should use the [store-specific private review channels and release checklist](mobile-store/README.md#private-review-and-release-qualification).

## Prepare one computer per reviewer

Give the reviewer a clean, single-user disposable computer or VM with a private console and a bridged network the phone can reach. Use an isolated test LAN with peer traffic enabled. Allow the phone to reach the demo process on that interface only. Keep loopback private. Do not forward ports, publish a tunnel, record the console, mount host directories or reuse a developer account, existing installation, repository with secrets, or real phone profile.

Use a clean source snapshot matching the phone build. Install Node 24.21.0, pnpm 12.14.0 and OpenSSL on PATH. From the repository root run `pnpm install --frozen-lockfile`. No desktop app, T3 account, provider key or live repository is needed. Leave a terminal in that directory. Find the computer's private LAN IPv4 address in network settings and substitute it for `LAN_IP` in the private instructions. For an automated preflight run `node --conditions=factory-source --test scripts/reviewer-demo.test.mjs` on loopback.

Supply only the following walkthrough and private console access through the store's restricted review channel. Never include a pairing link, QR, token, private address or console access in public material, logs, screenshots or evidence. The reviewer generates each invitation locally.

## Private reviewer walkthrough

1. Start with a fresh install of the submitted phone app on a clean test device. Join the computer's test Wi-Fi. On the prepared computer, enter `pnpm reviewer-demo LAN_IP` in the supplied terminal. Keep it open. Ignore loopback listener messages.
2. Open the file named after **Open privately on this computer** in a local browser on that computer. Keep this QR private. It works once for five minutes. Before pairing, type `renew` in the running terminal and press Return to replace an expired code. Close and reopen the file to see the new code.
3. On **Connect to AgentEasel**, tap **Scan pairing code**. Allow camera and local network access when prompted. Scan the computer screen. When your phone says **Approve this phone on your computer**, type `approve` in the terminal and press Return. Close the QR tab. If your phone isn't waiting, do not approve. Reset instead.
4. Expect **Inbox** with **Clearer onboarding copy** under **New results**. Tap it and inspect the Run and its result, “Updated the Atlas welcome copy.” After viewing, find it again in **Runs**. The sample is read-only. Other features such as starting work and browsing the library are unavailable.
5. To finish, open connection settings and choose **Disconnect this phone**. Type `quit` in the terminal to revoke access and remove the fixture. The computer session also stops automatically after 30 minutes from launch. Renewal never extends this limit.
6. For a reset, lost connection or expired session, quit any running demo and repeat from step 1 with a clean phone install. Old invitations and saved access will not work. If scanning fails, check camera permission, the LAN address and Wi-Fi peer connectivity. Request a replacement computer through the private review channel if needed.

## Isolation and verification

Each invocation creates a temporary home, database, TLS authority, sample project and simulated workers using the [phone fixture model](adr/0008-phone-journeys-own-one-fixture-world-and-one-fresh-install.md). The host API and unrestricted fixture listener stay on loopback. Only the restricted HTTPS listener is advertised. It accepts protocol and pairing checks, normal one-use redemption, disconnect, Run navigation and the one sample detail. The computer operator approves locally. Treat local console access as control of that disposable machine.

After review, discard the machine and clear the test phone even after normal shutdown. A crash or forced termination can leave temporary files, and offline data may remain on the device after revocation.

For independent verification give a new tester only the prepared environment and private walkthrough. Have them expire and renew a code, pair, inspect the result, disconnect, reset and repeat. Record build, platform, pass/fail per step and any confusing wording without capturing screens or identifiers. Automated transport checks do not establish native camera, LAN or independent tester signoff.
