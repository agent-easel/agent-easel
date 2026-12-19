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

Before packaging, Beta reuses a successful **Quality** push run for the exact commit on `main` (or a passing PR **Quality gate** whose tested tree matches the Beta tree) and a successful full Chromium suite from the merged PR when the tree tested by the shards matches the Beta tree. A PR check that skipped the suite cannot certify the tree. For any missing result, Beta runs the corresponding gate on Ubuntu, using the same eight isolated shards as PRs for browser journeys.

The **Desktop build** job runs the Chromium keyboard shortcut journeys on macOS and verifies the signed, notarized package with Gatekeeper and the packaged probe. It writes `beta-mac.yml` for the Beta update feed. The
`publish` job of the Beta workflow then creates a draft prerelease targeting the built commit with notes generated since the previous beta, writes the same update metadata as a Release, uploads the complete asset set, compares SHA-256 digests, checks the frozen bridge metadata and publishes it
as a prerelease that is never marked latest. The landing deployment then refreshes the feed. A failed attempt deletes its own still-draft prerelease, which has no tag yet; the next run uses a new number.

Beta builds deliberately skip the release PR and maintainer qualification: they reach beta installations without a human gate. Choose the beta channel only for installations
that accept that risk. Stable installations never see prereleases because the feed's `latest-mac.yml` names only the newest Release. The feed's `beta-mac.yml` names the newer of the latest beta build and Release. The updater never installs an older version: an installation that leaves the beta channel keeps its
beta until a newer Release is published.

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
- `simulated-store-build-numbers`: optional `ios=N,android=N`, the highest build number each store already holds. It stands in for store history until store integration exists; nothing reads a store.

The candidate is the commit that received the dispatch (`github.sha`). There is no ref or SHA input. A dispatch from any other ref, or with an invalid version, platform selection or desktop list, fails before any check runs. Quality runs `pnpm check` as Beta does. For each selected platform, `phone-journeys.yml` builds the exact candidate from source without reusing a cached app. Every shard tests the same artifact on a separate runner. The workflow reports `ios-passed` or `android-passed` as `true` only when all shards for that platform pass. A selected platform that was skipped fails the check.

Validation is credential-free: every validation job has only `contents: read`, and the workflow uses no secrets, signing or store access. Only the opt-in allocation job below has an environment or write access. The **Record candidate** job publishes a step summary and a versioned JSON record, as the `record` job output and the `mobile-release-candidate-<attempt>` artifact:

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

A dispatch with `allocate: true` adds the **Allocate build numbers** job. It runs only when the candidate job succeeded with `authorized == 'true'`, and it is the workflow's only job with write access (`contents: write` to update the state branch, `actions: read` to read the approval evidence) or an environment. A dry run (`allocate: false`) skips it, so dry runs need no environment, approval or credentials. The job holds no store credentials, and it signs, stamps and uploads nothing.

### Repository setup

A maintainer with admin access configures this once, under **Settings → Environments**:

1. Create the `mobile-release` environment and add no environment secrets.
2. Under **Required reviewers**, add at least one maintainer or team. Selecting **Prevent self-review** is recommended, so a different maintainer approves each dispatch.
3. Clear **Allow administrators to bypass configured protection rules**.
4. Under **Deployment branches and tags**, choose **Selected branches and tags** and add exactly one rule: ref type **Branch**, name pattern `main`.

GitHub creates a missing environment with no protection when a job names it, so the gate alone does not prove approval. Before any write, the job reads the environment through the REST API and fails closed unless it exists, has a required-reviewers rule with at least one reviewer, and allows deployments only from the single branch rule `main`. It then reads this run's review history (`GET /repos/{owner}/{repo}/actions/runs/{run_id}/approvals`) and requires an `approved` review for that same environment ID. A missing environment, unreadable settings, an extra branch or tag rule, a pending, rejected or absent review, or a review of another environment or another run stops the job before it touches the state. An administrator bypass leaves no approval, so it fails too. GitHub keeps one review history per run rather than per attempt, so on a re-run this check also accepts an earlier attempt's approval. The environment's required-reviewer rule still gates the re-run job itself.

### State

Build numbers live on a dedicated branch, `mobile-release-state`, whose history is unrelated to `main` and holds one file, `mobile-release.json`. Desktop Release and Beta discovery reads Releases and `v*` tags and never sees it, and no workflow runs on it: the only `push` triggers name `main`, and pushes made with `GITHUB_TOKEN` start no workflow runs anyway. Do not open pull requests from it, delete it, or cover it with a branch ruleset that blocks `github-actions[bot]`. Every change is a new commit whose parent is the state it read, pushed with `git push --force-with-lease=refs/heads/mobile-release-state:<the commit it read>`; the first push requires the branch to be absent. A writer whose read went stale is rejected, re-reads and tries again, so concurrent runs cannot duplicate or lower a number. The branch's commit log is the audit history. To inspect it: `git fetch origin mobile-release-state && git show FETCH_HEAD:mobile-release.json`.

The state keeps, per platform, the highest number ever reserved (`buildNumbers`) and the highest simulated store build any dispatch has reported (`observedStoreBuildNumbers`), and under `candidates.<run ID>` the candidate record from that run, in the `agent-easel/mobile-release-candidate` schemaVersion 1 shape, with `builds.<platform>` filled in:

- `allocation`: the current `buildNumber`, the `runAttempt` that reserved it, the `previousBuildNumber` and observed `storeBuildNumber` it was computed from, and the `approvedBy` reviewers. A new number is one more than the larger of the platform's highest reserved number and its observed store mark.
- `receipts`: an append-only history. Uploader jobs add `uploaded` (artifact SHA-256, symbol references, optional store ID), then `accepted` (store ID) or `rejected`. Allocation adds `superseded` entries that keep the replaced allocation and the reason.

The job also publishes the updated record as its `record` output, the `mobile-release-allocation-<attempt>` artifact and a step summary.

Each allocation first raises a platform's observed store mark to the dispatch's `simulated-store-build-numbers` value when that is higher; the mark never falls. A state written before the mark existed recovers it from the store builds recorded in its current and superseded allocations.

### Retries and receipts

A re-run repeats its dispatch's inputs, including the simulated store numbers, but compares against the observed store mark, so it also sees store builds that later dispatches reported. Re-running a run reconciles each selected platform on its own:

| Platform state | Re-run result |
| --- | --- |
| No allocation | Reserve a number. |
| Allocated, no artifact, observed store mark below the number | Keep the number (`reused`); nothing is written. |
| Allocated, no artifact, observed store mark at or above the number | Supersede it (`store-ahead`) and reserve a new number. |
| Uploaded, not accepted | Supersede it (`rebuilt`) and reserve a new number, since the store has consumed it. |
| Rejected | Supersede it (`rejected`) and reserve a new number. |
| Accepted | Leave the platform unchanged. |

A re-run whose candidate differs from the stored one (commit, version, platforms or desktop versions) is refused. A different dispatch is a new run with its own numbers.

Later uploader jobs record receipts with `node scripts/mobile-release-builds.mjs receipt`, from a job in the same run that is gated by the same environment and has the same permissions. They pass `RECEIPT_PLATFORM`, `RECEIPT_KIND` (`uploaded`, `accepted` or `rejected`), `RECEIPT_BUILD_NUMBER`, and as the kind requires `RECEIPT_ARTIFACT_SHA256`, `RECEIPT_SYMBOLS` (comma-separated) and `RECEIPT_STORE_ID`. The command checks approval the same way, then accepts a receipt only for the platform's current build number. An identical repeat is a no-op. It refuses a second, different artifact under one number (a rebuilt artifact needs a new number), acceptance or rejection without an upload, acceptance or rejection that names a store ID other than the upload's, and any change to an accepted or rejected build. A refused rejection leaves the upload open for its acceptance under the upload's store ID.

