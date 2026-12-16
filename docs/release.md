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

## Mobile release candidates

The phone app (`apps/mobile`) has its own release cadence. The **Mobile Release** workflow (`.github/workflows/mobile-release.yml`) runs only on a manual dispatch from `main`; desktop Releases and nightly Beta builds never start it. Its inputs are:

- `mobile-version`: the mobile display version, `MAJOR.MINOR.PATCH`, shared by both platforms.
- `platforms`: `both` (default), `ios` or `android`.
- `supported-desktop-versions`: the comma-separated desktop versions this phone build supports, each `X.Y.Z` or `X.Y.Z-beta.N`. The repository keeps no compatibility list, so the maintainer states it on every dispatch.

The candidate is the commit that received the dispatch (`github.sha`); there is no ref or SHA input. A dispatch from any other ref, or with an invalid version, platform selection or desktop list, fails before any check runs. Every job then checks out that SHA: Quality runs `pnpm check` as Beta does, and the selected platforms run the phone journeys (`phone-journeys.yml`, whose `ios` and `android` inputs default to both for pull requests). Each platform job reports `passed=true` from its last step, so a platform that was selected but skipped cannot pass.

Validation is credential-free: every job has only `contents: read`, and the workflow uses no secrets, environment, signing or store access. The **Record candidate** job publishes a step summary and a versioned JSON record, as the `record` job output and the `mobile-release-candidate-<attempt>` artifact:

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
