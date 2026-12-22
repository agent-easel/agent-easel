# Public mobile store promotion

Follow [#840](https://github.com/agent-easel/agent-easel/issues/840) independently for App Store Connect and Google Play. The release owner authorizes a specific build for each store. Keep the other store pending if its evidence or approval is incomplete.

## Assemble the selected store's evidence

1. Copy the full candidate record from the [release ledger](../release.md#mobile-build-numbers) into the local evidence file as `candidate`. Use the record with the selected platform's current allocation and its upload and acceptance receipts. An upload claim can precede transfer. The acceptance receipt and the physical installation establish which build reached beta. Verify the app, version and build identity against the original evidence before signing off.
2. Record the passing physical beta rehearsal for that build under [#839](https://github.com/agent-easel/agent-easel/issues/839). Follow the [rehearsal procedure](../release.md#physical-beta-upgrade-rehearsal), including the in-place update, fresh QR and link pairing, launch, Inbox, Run actions and offline recovery. Include the current stable and oldest supported desktop versions and every desktop version the candidate declares. Keep the dated device, OS, desktop results and recovery evidence with the release record. Stop for any failed, blocked or untested prerequisite.
3. Record per-store listing approval and independently verified reviewer access under [#836](https://github.com/agent-easel/agent-easel/issues/836). Confirm the [listing and disclosures](README.md) and [reviewer walkthrough](../mobile-reviewer-demo.md), including expiry, renewal and reset. Resolve eligibility and outstanding review access issues before approval.
4. Have the release owner explicitly approve public promotion for the exact build after reviewing those records. Record the owner, decision and date in the release log. Workflow, TestFlight and Play internal testing approvals cover beta delivery only.

Keep the evidence file local and use disposable fixtures when practicing. Exclude credentials, contact details, private addresses, device IDs, pairing links and QR codes. Keep any necessary reviewer access instructions in the store's restricted review channel.

## Run the offline check

From the repository root, run one command for the store being considered.

```sh
node scripts/mobile-store-promotion.mjs app-store /path/to/evidence.json
node scripts/mobile-store-promotion.mjs google-play /path/to/evidence.json
```

In the JSON file, place the three attestations under `stores.app-store` or `stores.google-play`. A file can contain both stores. Each attestation includes its own `build` object copied from the identity shown in the source evidence, so a verdict copied from another build fails the check.

| Field under the selected store | Required contents |
| --- | --- |
| `rehearsal` | `build`, `verdict: "passed"` and `desktopVersions` as an array of the versions that passed |
| `readiness` | `build`, `listingApproved: true` and `reviewerAccessVerified: true` |
| `approval` | `build`, `decision: "approve-public-promotion"` and `owner` as the approving owner's name |

Use the following fields in each `build` object. The values illustrate an iOS fixture. The three attestations must agree with the candidate and receipts.

```json
{
  "store": "app-store",
  "repository": "fixture/agent-easel",
  "runId": 314,
  "uploadAttempt": 2,
  "sha": "1111111111111111111111111111111111111111",
  "mobileVersion": "1.2.3",
  "buildNumber": 42,
  "storeId": "asc-build-42",
  "artifactSha256": "2222222222222222222222222222222222222222222222222222222222222222"
}
```

Use the upload receipt's attempt and artifact SHA-256. Settlement can occur on a later attempt. For iOS, `storeId` is the App Store Connect build ID from the accepted receipt. For Android, use the Play version code as a decimal string in `storeId` and as a number in `buildNumber`. The app for both stores is `app.agenteasel.mobile`.

Exit 0 prints a JSON summary with the selected store, mobile version, build number, commit, run ID and public approval state. Use the evidence file to look up the App Store Connect build ID. Exit 1 blocks promotion and prints the prerequisite to resolve. The command reads the supplied JSON locally. It checks consistency, and the owner must establish the evidence's provenance and current validity before submission.

## Submit and track the existing upload

Maintain a dated log per store keyed by the candidate SHA, workflow run and upload attempt, mobile version, uploaded artifact digest, and exact App Store Connect build ID and number or Play version code. Record the operator and redacted supporting evidence for each event.

| Event | Record |
| --- | --- |
| Owner approval | Owner, date, exact build, rehearsal and readiness evidence, and dry-run result |
| Submission | Submitted build, store submission or release reference, release settings and timestamp |
| Review | Pending, approved or rejected, timestamp, and any required remediation |
| Public availability | First verified production install from the public listing, observed version and build, market and rollout percentage where applicable |

After separate authorization to submit, confirm the console still shows the approved build for the correct app. For iOS, attach the existing uploaded build to the App Store version and send it for App Review using manual release timing. For Android, select the existing tested artifact by version code from the internal release for the production release, then submit it for review. Coordinate publication timing using the controls available for that release. Stop if the build is missing, ineligible or ambiguous. An approved review still requires its own availability check.

For first publication, plan a monitored release window with the owner and confirm eligibility and supported markets. Treat exposure as full within those markets unless the store explicitly offers a narrower option for that release. Verify public availability with a fresh install outside TestFlight or the Play internal track. For subsequent updates, choose App Store phased release or Play staged rollout where available. Record the initial exposure, planned increases and who can pause or halt them. Require the monitoring owner's signoff before increasing exposure or allowing the next phase.

If review rejects the submission, record the reason and hold that store. When the fix only changes metadata or reviewer setup, renew the affected readiness evidence, reconfirm owner approval and rerun the check before resubmitting the same eligible build. If any binary changes are needed, follow the corrective build procedure below. Record the next submission and review as new events.

## Monitor, halt and correct

Before publication, the release owner names a monitoring owner and backup per store and records the monitoring window and escalation contact. Monitor store crash reports, support reports and disposable smoke checks after public availability, after each exposure increase and daily during the first week. Verify cold launch, fresh QR and link pairing, retained pairing after an update when applicable, and use with the current stable and oldest supported desktop versions. Record sample counts and delayed or unavailable store metrics.

Use these stop thresholds unless the release owner records stricter ones before submission.

- **Crashes** halt on one reproducible new crash on a supported configuration.
- **Launch** halt on one reproducible cold-launch failure on a supported device.
- **Pairing** halt on one reproducible QR or link pairing blocker with a supported desktop, or one confirmed loss of pairing during a supported update.

Hold further increases while a credible report is being reproduced or the required smoke checks are incomplete. If a threshold is reached, the monitoring owner alerts the release owner, records the affected build and pauses the App Store phase or halts the Play stage wherever the console permits. Users who already received the build may still have it. If exposure cannot be reduced, record that decision and prioritize the correction with the owner. Evaluate the stores independently.

Keep the declared desktop versions compatible during containment, including for users already on the affected mobile build. If a correction changes the binary, make a new candidate from the corrected commit and allocate a higher build number or version code through the [existing beta delivery process](../release.md#mobile-build-numbers). Repeat physical beta rehearsal, desktop compatibility, readiness confirmation and explicit public approval for that new build before submission. Start a new event log linked to the affected release.
