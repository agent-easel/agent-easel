# Release

## Toolchain and commands

Electron, electron-builder, electron-updater, `@electron/rebuild` and esbuild are pinned exactly in `apps/desktop/package.json` and the lockfile. Electron is kept one patch behind the newest when that
release is inside pnpm's minimum release age rather than adding an exclusion.

```sh
pnpm install --frozen-lockfile
pnpm desktop:package          # local build: base version + HEAD identity
pnpm desktop:package:release  # clean checkout, release version, optional release feed
pnpm desktop:package:beta 12  # clean checkout, beta build 12 of the next patch, optional feed
pnpm desktop:probe /absolute/report.json
pnpm --filter @agent-easel/desktop start   # stage, then run the shell from source output
```

`pnpm build` (and the quality gate) bundles `apps/desktop/build/` without native rebuild or network. Packaging rebuilds the native `fs-ext` addon for Electron in isolation; the workspace's Node binary must remain untouched so source operation and tests still work. Packaging needs Xcode Command Line Tools and network access for Electron
headers; output lands in `apps/desktop/release/` as `AgentEasel-<version>-arm64.dmg`, `-arm64.zip` (Squirrel.Mac input) and blockmaps. Filenames match GitHub's release download names so update metadata and checksums remain valid after upload.

## Beta builds

A beta build is a signed prerelease of `main` for installations on the beta update channel. The **Beta** workflow (`.github/workflows/beta.yml`) runs nightly at 02:00 UTC and builds only when `main` moved since the
last published beta; a manual dispatch from `main` always builds. Its build number is the workflow run number, so its version is `<major>.<minor>.<patch+1>-beta.<run number>` of the current product version and its tag is
`v<version>`. release-please ignores these tags: it locates the last Release by the version in its manifest.

Before packaging, the **Desktop checks** workflow reuses a successful **Quality** push run for the exact commit on `main` (or a passing PR **Quality gate** whose tested tree matches the commit's tree) and a successful full Chromium suite from the merged PR when the tree tested by the shards matches. A PR check that skipped the suite cannot certify the tree. For any missing result, it runs the corresponding gate on Ubuntu, using the same twelve isolated shards as PRs for browser journeys.

The **Desktop build** job runs the Chromium keyboard shortcut journeys on macOS and verifies the signed, notarized package with Gatekeeper and the packaged probe. It writes `beta-mac.yml` for the Beta update feed. The
`publish` job of the Beta workflow then creates a draft prerelease targeting the built commit with notes generated since the previous beta, writes the same update metadata as a Release, uploads the complete asset set, compares SHA-256 digests, checks the frozen bridge metadata and publishes it
as a prerelease that is never marked latest. The landing deployment then refreshes the feed. A failed attempt deletes its own still-draft prerelease, which has no tag yet; the next run uses a new number.

Beta builds deliberately skip the release PR and maintainer qualification: they reach beta installations without a human gate. Choose the beta channel only for installations
that accept that risk. Stable installations never see prereleases because the feed's `latest-mac.yml` names only the newest Release. The feed's `beta-mac.yml` names the newer of the latest beta build and Release. The updater never installs an older version: an installation that leaves the beta channel keeps its
beta until a newer Release is published.

## Stable releases

Merging the Release PR tags its commit and creates a draft Release. The **Release** workflow (`.github/workflows/release.yml`) then runs the same **Desktop checks** as Beta on that commit, builds it and publishes the draft. Neither workflow runs the quality gate or the full browser suite on macOS.

When a run fails before publishing, the draft and its tag remain, and a `v*` tag cannot be moved. Start **Release** manually on `main` with that tag. It checks and builds the tagged commit again with the current workflows, so a workflow fix on `main` applies to it. A fix to the application or its tests needs a new version.

## Desktop Universal Links

The desktop handles only the navigation route `https://agenteasel.app/open`, with definition/server/owner identity carried in its fragment. The main app's signed entitlement is `applinks:agenteasel.app`. Helpers and unsigned developer packages keep JIT-only entitlements; they do not claim domain association.

### Signing prerequisite

Associated Domains is a restricted entitlement: [Apple TN3125](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles#Entitlements-on-macOS) requires provisioning-profile authorization for restricted macOS entitlements and specifies `Contents/embedded.provisionprofile`. Apple's [macOS capabilities table](https://developer.apple.com/help/account/reference/supported-capabilities-macos/) supports Associated Domains for Developer ID distribution. The rendered table's checkmarks matter; text-only copies may omit them. [electron-builder's `mac.provisioningProfile`](https://www.electron.build/mac.html#provisioningprofile) accepts the profile file path.

The observed notarized AgentEasel release is signed by Developer ID team `F83XY5TCSS` with bundle identifier `app.agenteasel.desktop`. The site association therefore names `F83XY5TCSS.app.agenteasel.desktop`. This is public signing/bundle metadata, not a credential. The new signed application must claim that exact application identifier; the shared build verifies it rather than silently accepting a mismatched prefix or team.

The signed main-app entitlement file explicitly declares `com.apple.application-identifier=F83XY5TCSS.app.agenteasel.desktop`; the non-sandboxed signer does not inject it automatically. Both beta and stable packaging use that file. Helpers and unsigned developer packages use the separate JIT-only entitlement file, without the application identifier or Associated Domains.

For both beta and stable builds:

1. In that team's Apple Developer account, enable Associated Domains for the explicit desktop App ID and create or refresh its **Developer ID** provisioning profile, authorizing the distribution certificate already used by `CSC_LINK`. This task does not create, fetch or inspect that profile.
2. Set repository Actions secret **`MAC_PROVISIONING_PROFILE`** to the base64 encoding of the downloaded `.provisionprofile` file. Keep it out of plain Actions variables, workflow outputs, logs, issues and repository files.
3. Both `beta.yml` and `release.yml` pass this required secret to `desktop-build.yml`. Its signing step decodes the profile under `umask 077` into `$RUNNER_TEMP/agenteasel.provisionprofile`, exports `FACTORY_MAC_PROVISIONING_PROFILE` to electron-builder, and removes that file and the notary key in the always-run cleanup step. No profile contents are printed or included in diagnostic artifacts.
4. The existing signature/Gatekeeper checks remain in place. The build additionally requires an embedded profile and verifies the signed application identifier and associated-domain entitlement. Missing profile configuration fails the signed beta/release build; enabling the entitlement alone is not sufficient.

For a local signed package, set `FACTORY_MAC_PROVISIONING_PROFILE` to the downloaded profile's absolute path alongside the existing signing configuration. Ordinary unsigned `pnpm desktop:package` needs neither a profile nor signing credentials and does not receive restricted entitlements.

### Site association

The existing Landing workflow owns `agenteasel.app`. Vite copies these repository files unchanged:

- `apps/landing/public/.well-known/apple-app-site-association` → `https://agenteasel.app/.well-known/apple-app-site-association`, JSON, no extension or redirect. It allows only `/open` for the desktop App ID.
- `apps/landing/public/open` → `https://agenteasel.app/open`, HTML. It is a script-free informational fallback with no tracking, target resolution or custom-protocol redirect.

`apps/landing/vercel.json` supplies exact content types and the handoff page's no-referrer/CSP headers. Follow the existing Landing workflow's published-stable-version gate; a beta feed refresh does not bypass that gate. Deploy the association using that existing path before owner testing, and verify an HTTPS 200 response with no redirect. This change performs no deployment and adds no new deployment workflow.

Apple caches association files. Installation/update, first launch and the user's remembered app/browser choice affect association behavior; see [TN3155](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links). The owner has deferred actual rendered T3 Code cold/running qualification to beta testing. Verify the full fragment survives `continue-activity`, the intended editor is visible, unsaved edits remain guarded, and both T3 system-link and internal-preview behavior are understood. Local synthetic activity tests are not proof of OS association or an external T3 click.

## Run phone tests on demand

Opening or updating a pull request does not start mobile E2E. **Controlled UI journeys** checks the selected Chromium suite. Mobile unit tests and static checks still run through the quality gate.

- In **Actions → Phone E2E → Run workflow**, select the PR branch and choose `both`, `ios` or `android`. This tests the branch commit at dispatch time.
- To test the PR merged with its base, including a PR from a fork, apply the `run-phone-e2e` label. This starts both platforms once on the current merge commit. Remove and reapply the label to test a later revision. A push alone does not repeat the run.

The [on-demand workflow](../.github/workflows/phone-e2e.yml) has read-only repository access. A failure is visible in its own run and does not change the required Chromium check. Manual checks cannot qualify a release candidate.

On-demand runs reuse an app only after an exact cache hit and platform verification. Running on `main` can populate a cache shared with branches. Label-triggered runs write only in the PR's cache scope, and fork and Dependabot PRs skip the app cache save step. Pushing to `main` alone does not build the phone apps.

## Mobile release candidates

The phone app (`apps/mobile`) has its own release cadence. The **Mobile Release** workflow (`.github/workflows/mobile-release.yml`) runs only on a manual dispatch from `main`; desktop Releases and nightly Beta builds never start it. Its inputs are:

- `mobile-version`: the mobile display version, `MAJOR.MINOR.PATCH`, shared by both platforms.
- `platforms`: `both` (default), `ios` or `android`.
- `supported-desktop-versions`: the comma-separated desktop versions this phone build supports, each `X.Y.Z` or `X.Y.Z-beta.N`. The repository keeps no compatibility list, so the maintainer states it on every dispatch.
- `allocate`: `false` (default) for a dry run that only validates and records the candidate. `true` also reserves build numbers after approval (see below).
- `simulated-store-build-numbers`: optional `android=N`, the highest build number Google Play already holds. It stands in for Play history until Play integration exists. iOS history is read from App Store Connect, and an allocation that names `ios=` here is refused.
- `testflight`: `false` (default). With `allocate: true` and `platforms: ios`, enabling it combines history, allocation and delivery in one approval after validation. See **TestFlight delivery**.

The candidate is the commit that received the dispatch (`github.sha`). There is no ref or SHA input. A dispatch from any other ref, or with an invalid version, platform selection or desktop list, fails before any check runs. Quality runs `pnpm check` as Beta does. For each selected platform, `phone-journeys.yml` builds the exact candidate from source without reusing a cached app. Every shard tests the same artifact on a separate runner. The workflow reports `ios-passed` or `android-passed` as `true` only when all shards for that platform pass. A selected platform that was skipped fails the check.

Validation is credential-free: every validation job has only `contents: read`, and no validation job uses secrets, signing or store access. Only the opt-in jobs below have an environment, store credentials or write access. The **Record candidate** job publishes a step summary and a versioned JSON record, as the `record` job output and the `mobile-release-candidate-<attempt>` artifact:

| Field | Meaning |
| --- | --- |
| `schema`, `schemaVersion` | `agent-easel/mobile-release-candidate`, `1` |
| `workflowRun` | repository, workflow ref, run ID, attempt, run number and URL |
| `ref`, `sha` | `refs/heads/main` and the frozen commit |
| `mobileVersion`, `platforms`, `supportedDesktopVersions` | the validated dispatch |
| `checks` | Quality result, phone journeys result and each selected platform's result (`success`, `failure`, `cancelled`, `skipped` or `missing`) |
| `authorized` | `true` only when Quality and every selected platform succeeded |
| `builds.<platform>` | `allocation: null` and `receipts: []`, filled by later stages |

A record that is not authorized still uploads, then the job fails. A later approval-gated stage depends on `candidate`, requires `needs.candidate.result == 'success'` and `needs.candidate.outputs.authorized == 'true'`, and checks the record's schema, version and SHA before using it.

## Mobile build numbers

Except for iOS-only TestFlight delivery, a dispatch with `allocate: true` adds the **Allocate build numbers** job. It runs only when the candidate job succeeded with `authorized == 'true'`. It has `contents: write` to update the state branch and `actions: read` to read the approval evidence. A dry run (`allocate: false`) skips it, so dry runs need no environment, approval or credentials. The job holds no store credentials, and it signs, stamps and uploads nothing.

For standalone allocation with iOS or a two-platform release, the **Read App Store Connect history** job runs first in the `ios-testflight` environment with the individual TestFlight key and `contents: read`. The `store_history` lane writes every AgentEasel build App Store Connect holds (store ID, version, build number, processing state, expiry and availability in AgentEasel Internal) as `agent-easel/testflight-history` schemaVersion 1. Allocation refuses a history for another app, or one whose AgentEasel Internal is not an internal group with automatic distribution. The highest iOS build number becomes the iOS store mark, and the history reconciles this run's existing iOS allocation before any number changes (see **TestFlight delivery**). A non-numeric store build number fails closed.

### Repository setup

A maintainer with admin access configures this once, under **Settings → Environments**:

1. Create the `mobile-release` environment and add no environment secrets.
2. Under **Required reviewers**, add at least one maintainer or team. Selecting **Prevent self-review** is recommended, so a different maintainer approves each dispatch.
3. Clear **Allow administrators to bypass configured protection rules**.
4. Under **Deployment branches and tags**, choose **Selected branches and tags** and add exactly one rule: ref type **Branch**, name pattern `main`.

GitHub creates a missing environment with no protection when a job names it, so the gate alone does not prove approval. Before any write, the job reads the environment through the REST API and fails closed unless it exists, has a required-reviewers rule with at least one reviewer, and allows deployments only from the single branch rule `main`. It then reads this run's review history (`GET /repos/{owner}/{repo}/actions/runs/{run_id}/approvals`) and requires an `approved` review for that same environment ID. A missing environment, unreadable settings, an extra branch or tag rule, a pending, rejected or absent review, or a review of another environment or another run stops the job before it touches the state. An administrator bypass leaves no approval, so it fails too. GitHub keeps one review history per run rather than per attempt, so on a re-run this check also accepts an earlier attempt's approval. The environment's required-reviewer rule still gates the re-run job itself.

### State

Build numbers live on a dedicated branch, `mobile-release-state`, whose history is unrelated to `main` and stores the ledger in `mobile-release.json`. Each commit also includes a minimal `apps/landing/vercel.json` with Git deployments disabled so Vercel can resolve its project root and skip the branch. Desktop Release and Beta discovery reads Releases and `v*` tags and never sees it, and no workflow runs on it: the only `push` triggers name `main`, and pushes made with `GITHUB_TOKEN` start no workflow runs anyway. Do not open pull requests from it, delete it, or cover it with a branch ruleset that blocks `github-actions[bot]`. Every change is a new commit whose parent is the state it read, pushed with `git push --force-with-lease=refs/heads/mobile-release-state:<the commit it read>`; the first push requires the branch to be absent. A writer whose read went stale is rejected, re-reads and tries again, so concurrent runs cannot duplicate or lower a number. The branch's commit log is the audit history. To inspect it: `git fetch origin mobile-release-state && git show FETCH_HEAD:mobile-release.json`.

The state keeps, per platform, the highest number ever reserved (`buildNumbers`) and the highest simulated store build any dispatch has reported (`observedStoreBuildNumbers`), and under `candidates.<run ID>` the candidate record from that run, in the `agent-easel/mobile-release-candidate` schemaVersion 1 shape, with `builds.<platform>` filled in:

- `allocation`: the current `buildNumber`, the `runAttempt` that reserved it, the `previousBuildNumber` and observed `storeBuildNumber` it was computed from, and the `approvedBy` reviewers. A new number is one more than the larger of the platform's highest reserved number and its observed store mark.
- `receipts`: an append-only history. Uploader jobs add `uploaded` (artifact SHA-256, symbol references, optional store ID), then `accepted` (store ID) or `rejected`. Allocation adds `superseded` entries that keep the replaced allocation and the reason.

The job also publishes the updated record as its `record` output, the `mobile-release-allocation-<attempt>` artifact and a step summary.

Each allocation first raises a platform's observed store mark to the App Store Connect mark for iOS, or the dispatch's simulated Android value, when that is higher; the mark never falls. A state written before the mark existed recovers it from the store builds recorded in its current and superseded allocations.

### Retries and receipts

A re-run repeats its dispatch's inputs, including the simulated store numbers, but compares against the observed store mark, so it also sees store builds that later dispatches reported. Re-running a run reconciles each selected platform on its own:

| Platform state | Re-run result |
| --- | --- |
| No allocation | Reserve a number. |
| Allocated, no artifact, observed store mark below the number | Keep the number (`reused`); nothing is written. |
| Allocated, no artifact, observed store mark at or above the number | Supersede it (`store-ahead`) and reserve a new number. |
| Uploaded, not accepted | For iOS, reconcile first and stop if unsettled. For Android, supersede it (`rebuilt`) and reserve a new number. |
| Rejected | Supersede it (`rejected`) and reserve a new number. |
| Accepted | Leave the platform unchanged. |

A re-run whose candidate differs from the stored one (commit, version, platforms or desktop versions) is refused. A different dispatch is a new run with its own numbers. For iOS, an upload or acceptance in another run for the same commit and version blocks a new number. Delivery checks again before building and when recording the upload, since two runs can allocate before either uploads.

Later uploader jobs record receipts with `node scripts/mobile-release-builds.mjs receipt`, from a job in the same run that is gated by the same environment and has the same permissions. They pass `RECEIPT_PLATFORM`, `RECEIPT_KIND` (`uploaded`, `accepted` or `rejected`), `RECEIPT_BUILD_NUMBER`, and as the kind requires `RECEIPT_ARTIFACT_SHA256`, `RECEIPT_SYMBOLS` (comma-separated) and `RECEIPT_STORE_ID`. The command checks approval the same way, then accepts a receipt only for the platform's current build number. An identical repeat is a no-op. It refuses a second, different artifact under one number (a rebuilt artifact needs a new number), acceptance or rejection without an upload, acceptance or rejection that names a store ID other than the upload's, and any change to an accepted or rejected build. A refused rejection leaves the upload open for its acceptance under the upload's store ID.

## TestFlight delivery

Start **Mobile Release** manually on `main` with `platforms: ios`, `allocate: true` and `testflight: true`. After validation succeeds and the candidate is authorized, approve **Deliver to TestFlight** once in `ios-testflight`. This authorizes reading App Store Connect history, reserving the build number, signing and uploading to AgentEasel Internal. There is no separate pause before upload. A retry requires approval again.

With `platforms: both`, history and allocation still run separately before delivery. The Xcode 27 delivery job checks the run’s `ios-testflight` approval before state changes. Uploads are serialized across runs.

1. **Reconcile.** `node scripts/mobile-release-builds.mjs reconcile` reads a fresh App Store Connect history and decides from the state and the store alone. It can record a receipt or return an upload decision. Only the subsequent delivery steps can build and upload. An accepted build is left alone.
2. **Build.** `fastlane ios device_ipa` archives `NitroUI` for `generic/platform=iOS` with the allocated version and build number, signs it manually with the read-only Match App Store profile and exports an App Store Connect IPA with symbols. The simulator build and its ad hoc signature are unchanged.
3. **Verify.** `node scripts/ios-device-ipa.mjs` refuses the IPA unless it holds one `app.agenteasel.mobile` app for `iphoneos`, arm64 only, with the expected version and build number, bundled `main.hbc` (so a tester needs no development server), `Assets.car` and a declared 60-point iPhone AppIcon with a matching 2× or 3× PNG in the export. Its signature must verify under an Apple Distribution certificate, with `beta-reports-active`, no `get-task-allow` and the team's application identifier, and its profile must be an unexpired App Store profile of the same team. The profile must list the actual leaf signing certificate and grant each signed entitlement, including every keychain access group. A failure stops the job before anything is uploaded.
4. **Retain.** The `.xcarchive` with its dSYMs is encrypted with `RELEASE_ARCHIVE_PASSPHRASE` (AES-256, PBKDF2), because artifacts of this public repository are readable by anyone. The encrypted file is kept for 90 days as `ios-archive-<build>-<attempt>`.
5. **Preflight, record and upload.** The `upload_internal` lane verifies the IPA bundle ID and account access, then runs `node scripts/mobile-release-builds.mjs claim` immediately before transfer. Only the job that writes a new `uploaded` receipt can proceed. It holds the IPA SHA-256 and the symbol references `archive:actions/<artifact ID>`, `archive-sha256:<encrypted archive SHA-256>` and `dsym:<UUID>` for each dSYM. `fastlane ios upload_internal` then uploads and waits for processing.
6. **Settle.** A second reconcile records `accepted` with the store ID once the build is processed and available in AgentEasel Internal, or `rejected` once processing failed, the binary is invalid or the build expired, and then fails the job visibly.

To restore symbols: download the artifact named by the receipt, check its SHA-256, then run `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:RELEASE_ARCHIVE_PASSPHRASE -in AgentEasel.xcarchive.tar.gz.enc | tar -xzf -`. Keep a private copy before the artifact expires.

### Interrupted and ambiguous deliveries

First inspect fresh App Store Connect history and the original run’s ledger read-only. Match the app, version, build number, store ID where known, allocation and receipts. Stop transfers on ambiguity. With owner authorization, standalone `node scripts/mobile-release-builds.mjs reconcile` in the original run context can write a settlement receipt but cannot allocate, sign or upload. If that operation is unavailable, stop and escalate to the owner. Never approve a delivery retry just to reconcile.

For the current allocation, use these decisions before considering delivery:

| State and App Store Connect | Result |
| --- | --- |
| No upload receipt, store lacks the number | Eligible for an approved upload. |
| No upload receipt, store holds the number | Fail: an attempt may have been cancelled after Apple accepted it. Reconcile by hand. |
| Uploaded, store lacks the number | Fail: the upload may still become visible. Check again later. |
| Uploaded, still processing | Stop and check again later. |
| Uploaded, processed but not yet in AgentEasel Internal (including missing export compliance) | Stop and check again later. |
| Uploaded, processed, listed in AgentEasel Internal and reporting `IN_BETA_TESTING` internally | Record `accepted`; nothing is uploaded again. |
| Uploaded, failed, invalid or expired | Record `rejected`; require a higher number for any replacement. |
| Store number under another version, or held twice | Fail: reconcile by hand. |

Before a claim, fix any signing or preflight failure and retry the same allocation only with owner approval for that candidate and confirmation that the number remains unused. After a claim, even cancellation immediately before transfer is ambiguous. Store absence alone never releases a claim. A new dispatch for the same commit and version gets no new iOS number while another run’s build is uploaded or accepted.

Even if the rejection message suggests a re-run, check the candidate first. An iOS-only delivery retry runs allocation first. Allocation can reconcile a terminal rejection and reserve a higher number in the same invocation, then delivery can sign and upload from the original commit without another approval. Re-running a two-platform workflow can also replace a rejected allocation before delivery. Treat either retry as shipment approval. If the original candidate is obsolete, stop and require a newly authorized corrected candidate.

### Owner gates

Only the owner performs or approves these steps; no workflow does them:

- Add `MATCH_PASSWORD`, `MATCH_REPO_TOKEN` and a new random `RELEASE_ARCHIVE_PASSPHRASE` to the `ios-testflight` environment, keep the passphrase in the password manager, and approve each `ios-testflight` deployment.
- The iOS app declares [`ITSAppUsesNonExemptEncryption`](https://developer.apple.com/documentation/bundleresources/information-property-list/itsappusesnonexemptencryption) as `false` in `apps/mobile/ios/NitroUI/Info.plist`. Reassess this declaration when changing cryptography or linked libraries. Resolve any outstanding export compliance prompts for previously uploaded builds in App Store Connect.
- Add internal testers to AgentEasel Internal and keep its automatic distribution.
- When reconciling a delivery, confirm that `store_history` agrees with App Store Connect on the processing state and internal group availability.
- Record actual tester evidence for each release: an internal tester installs the build named by the `accepted` receipt from TestFlight on a physical iPhone and launches it with no development server. The workflow cannot observe installs.

## Physical beta upgrade rehearsal

### iOS · TestFlight builds 2 and 3

The owner confirmed pairing on build 2. Baseline behavior, the pairing method, desktop compatibility and preservation across an update still need evidence. [Run 50604112887](https://github.com/agent-easel/agent-easel/actions/runs/50604112887) for mobile version 0.1.0 at `9ba8141` left an `uploaded` receipt and ended with build 2 processed but unavailable in AgentEasel Internal at the final check. The receipt is written before transfer and the run annotation describes that check at the time. Current store availability and ledger settlement still need to be recorded.

The release owner performs the phone checks with disposable test data and approves any delivery. Follow this order:

1. **Preserve the upgrade installation.** Keep build 2 installed and paired to the same desktop throughout the rehearsal. Use a disposable test environment for Run actions and mark those checks blocked if the paired desktop cannot safely exercise them. Record the version and build from TestFlight, the phone model and OS, and the paired desktop version. Cold-launch build 2 without a development server. Open Inbox, open a seeded Run, start a disposable Run and verify it appears. Make the paired desktop unreachable without unlinking, check the offline state and that starting a Run is disabled, then restore reachability, tap Retry and verify Inbox and Run actions recover.
2. **Check fresh pairing separately.** Before build 2 becomes unavailable to fresh installs, use a spare phone for these checks. Start each route unpaired with its own disposable session and a new code. For QR, allow camera access, scan the code, confirm the expected desktop and open Inbox. For the pairing link, open it from outside the app, confirm the expected desktop and open Inbox. Record the routes independently. If a spare phone or build 2 is unavailable, mark the affected check blocked and preserve the upgrade installation. Keep automated journeys under [ADR 0008](adr/0008-phone-journeys-own-one-fixture-world-and-one-fresh-install.md).
3. **Complete build 2 compatibility.** Record the exact current stable and oldest supported desktop versions. In separate disposable sessions on the spare phone, test build 2 pairing, Inbox, opening and starting a Run, and offline recovery against each version. If the versions coincide, record one result per build. **Stop before delivery approval if any check in steps 1–3 is blocked, untested or failed.** Record the reason, preserve the paired installation and complete the baseline before proceeding.
4. **Gate the next delivery.** Inspect build 2 in App Store Connect and the original ledger read-only first. Follow [Interrupted and ambiguous deliveries](#interrupted-and-ambiguous-deliveries) for standalone reconciliation. Resolve outstanding export compliance questions in App Store Connect and stop while the receipt is unsettled. Never re-run delivery for 50604112887. It could ship a replacement from `9ba8141`, which predates [#896](https://github.com/agent-easel/agent-easel/pull/896). Even after terminal rejection, require a new authorized iOS-only candidate from `main` containing #896 and any necessary correction. The owner verifies the candidate version and desktop list, AgentEasel Internal and tester readiness, and that store and ledger marks yield build 3. If the number differs, stop and agree on a revised upgrade plan with the owner. Only then may the owner approve signing and upload. Wait for an `accepted` receipt and the same build in TestFlight.
5. **Update in place.** On the preserved phone use **Update** in TestFlight. Confirm build 3, open it, then quit and relaunch. Check that the same desktop is still connected and repeat the Inbox, Run and offline recovery checks from step 1. If asked to pair again, the desktop changes, or the update path requires reinstalling, stop and record the failure or blocker before doing any recovery that would discard evidence.
6. **Check build 3 compatibility.** After the in-place update and restart pass, repeat step 3’s desktop checks with build 3 on the spare phone. Compare both builds’ results and check build 3 against the candidate’s `supported-desktop-versions`. Record mismatches and untested versions explicitly.

Copy this record for each platform and use a row per check, desktop version and mobile build. Keep codes, pairing URLs, credentials, device IDs and host addresses out of the evidence.

| Date and tester role | Device model and OS | Store, version and build | Desktop version | Check | Result and redacted evidence or blocker |
| --- | --- | --- | --- | --- | --- |
| Owner confirmation | iPhone, details pending | TestFlight 0.1.0 (2) | Pending | Pairing, route unspecified | Owner-confirmed |
| Pending | Pending | TestFlight builds 2 and 3 | Stable and oldest supported, exact versions pending | Baseline, isolated QR and link, compatibility, in-place update and restart | Pending owner testing |

### Android · Play internal testing

Android is blocked on [#838](https://github.com/agent-easel/agent-easel/issues/838). After Play internal testing is available, record its device and OS, initial and update version codes, desktop versions, the same behavioral checks and any Play-specific blockers in a separate record. Keep the paired Play installation for the in-place update and use separate disposable sessions for fresh pairing. Physical installation, upgrade and Play recovery results are pending.

For the public release gate and operating procedure, see [Public mobile store promotion](mobile-store/promotion.md).

### Offline recovery evidence

Run `node --test scripts/mobile-release-builds.test.mjs` from the repository root. The tests use disposable local Git state, fixture store history and a stubbed uploader. The build numbers below are fixture values.

| Exercise | Local result |
| --- | --- |
| Transfer interrupted after claiming iOS build 1 | The stub records one upload invocation. The retry with no store visibility stops with zero new invocations. |
| Store visibility arrives after interruption | A retry with an internally available fixture records one acceptance with zero new invocations. A processed build outside the group leaves state unchanged. A fresh dispatch of the same delivered commit and version is refused. |
| Recovery while the other platform is already accepted | Reallocation of a fixture Android upload from 1 to 2 leaves the accepted iOS allocation and its receipts unchanged. This exercises the ledger without a Play uploader. |
| Store reports processing failed for iOS build 1 | Reconciliation records rejection. The next allocation reserves build 2, preserving the rejection and superseded allocation. |

For a real incident, the owner coordinates the release operator. Record the run and attempt, commit, version, platform, allocation, receipt kinds, observed store status, action and verdict. Follow [Interrupted and ambiguous deliveries](#interrupted-and-ambiguous-deliveries) starting with read-only inspection. For mismatched versions or store IDs, duplicate numbers or store visibility without a receipt, stop and escalate to the owner for manual reconciliation. After terminal rejection, fix the cause and obtain owner approval for the authorized corrected candidate before any replacement. For build 2, all [rehearsal gates](#physical-beta-upgrade-rehearsal) still apply. Confirm the corrective allocation is higher, check the other platform's ledger before and after, and record actual internal availability and physical launch separately. Store-side recovery and corrective delivery remain pending.
