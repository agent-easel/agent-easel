# AgentEasel iOS signing

The private repository `agent-easel/ios-certificates` stores Fastlane Match's encrypted Apple Distribution certificate, private key and App Store profile for `app.agenteasel.mobile`. The distribution identity is team-wide. Protect the passphrase separately from repository access. Do not copy decrypted files into this checkout, attach them to a run or use `match nuke`.

## Local provisioning

Use Ruby 4.0 with Bundler in `apps/mobile`. Install the locked gems with `bundle install`. Verify SSH write access to the private repository and select the Apple Developer team that owns the existing app. Supply `FASTLANE_TEAM_ID`, `FASTLANE_USER` and `MATCH_PASSWORD` through a local password manager. Fastlane can prompt for Apple authentication and 2FA.

Run `bundle exec fastlane ios provision` on a trusted Mac to create or refresh signing assets. This lane unlocks a dedicated AgentEasel-distribution keychain using the Match passphrase. Leave the login keychain as the system default. When rotating the passphrase, update the local keychain password separately. Check the encrypted commit on main in the private repository before relying on recovery from it.

## CI verification

The manual Verify iOS signing workflow uses GitHub-hosted macOS and a temporary keychain. Use a protected `ios-signing` environment limited to the main branch. Require manual approval and disallow administrator bypass. The single-maintainer setup allows the dispatcher to approve the job. Review the dispatch SHA before approving.

Store only these environment secrets for signing verification.

- `MATCH_PASSWORD` decrypts the Match store.
- `MATCH_REPO_TOKEN` is a fine-grained GitHub token restricted to `agent-easel/ios-certificates` with Contents read access and the default metadata permission. Renew it before expiry.

The workflow calls `bundle exec fastlane ios signing` in read-only mode. No Apple account password, App Store Connect key or permission to write certificates is needed. A successful import verifies signing asset availability. Archive validation, upload and tester distribution belong to the separate TestFlight release process.

## TestFlight access

The manual Verify TestFlight access workflow uses a separate main-only environment, `ios-testflight`, with manual approval and no administrator bypass. The single-maintainer setup allows the dispatcher to approve the job. Keep the individual key separate from the desktop credentials and the team-key Apple Store Access Preflight.

Store the individual key ID as `ASC_KEY_ID` and the Base64-encoded contents of the downloaded private key as `ASC_KEY_BASE64`. Do not supply an issuer ID. The Developer user must have access to AgentEasel alone. The `testflight_access` lane lists visible apps and fails if the bundle identifier or app count differs.

By default the workflow only verifies access. Select `create_internal_group` to run `ensure_internal_group` and create AgentEasel Internal with automatic distribution if missing. The lane leaves existing settings unchanged and fails on a matching external group. Add testers separately in App Store Connect.

The separate `upload_internal` lane takes an absolute `ipa:` path to an already signed archive. It checks the bundle ID and account visibility, then requires the approved Mobile Release job to claim the upload in the release ledger. It waits for processing and skips external distribution. Neither workflow option uploads a build.

The Mobile Release workflow uses the same environment for its App Store Connect history and TestFlight delivery jobs. `store_history` writes the app's builds and AgentEasel Internal availability as JSON. `device_ipa` installs the read-only Match assets and archives and exports the App Store signed device build. Delivery also needs `MATCH_PASSWORD`, `MATCH_REPO_TOKEN` and `RELEASE_ARCHIVE_PASSPHRASE` in `ios-testflight`; see [TestFlight delivery](release.md#testflight-delivery).
