# Apple store access and owner checklist

Apple readiness is independent of Google readiness. This checklist covers the existing
`app.agenteasel.mobile` identity, not signing, build upload or publication.

## Current evidence

| Item | Status |
| --- | --- |
| Apple account | Exists (reported by the owner; not checked live here) |
| Apple Developer Program team membership | Pending owner confirmation |
| Existing Bundle ID and App Store Connect app record | Pending owner verification |
| Access to the intended app | Pending an approved live preflight |
| Signing, provisioning, TestFlight and recovery owners | Pending owner confirmation |
| Offline evidence | `node --test scripts/apple-store-preflight.test.mjs`; synthetic keys and responses only |

Passing offline tests is not live access evidence. A successful preflight proves only that
the supplied key could read a matching app record at that time; it does not prove a human's
membership, signing rights, certificate validity, tester setup or ability to publish.
No live access, account/record creation, secret inspection, signing or publishing is part of
this implementation.

## Credential contract and scope

The supported credential is an **App Store Connect team API key with the Sales role**.
Sales is a read-oriented role that avoids app editing, signing/provisioning and upload
privileges; do not substitute Admin, App Manager or Developer. Apple does not offer a
generic “Read Only” role. The owner must confirm the role in App Store Connect: this
preflight cannot discover or attest the role of a key from a successful app GET.

Team keys apply to **all apps in that Apple account** and cannot be restricted to a single
app. The Sales role also permits reporting access; this is broader than the one request
made here. The private key remains a broad all-app credential even though the generated
token is narrow. The owner must explicitly accept and record that scope before provisioning.
Individual/user API keys, Apple ID passwords, app-specific passwords, signing certificates
and provisioning profiles are not supported. Individual keys use a different JWT subject
contract; do not supply them as team keys.

The script generates an in-memory ES256 JWT with a five-minute lifetime, issuer ID and
audience `appstoreconnect-v1`. Its scope is exactly:

```text
GET /v1/apps?filter[bundleId]=app.agenteasel.mobile
```

It issues that one GET against `https://api.appstoreconnect.apple.com`, with a 30-second
timeout, no redirects and no automatic retries. HTTP 200 alone is insufficient: there
must be exactly one valid `apps` record with a nonempty ID and the exact bundle ID.
No account, app, Bundle ID, key, certificate, profile or build is created or changed.
The JWT is request authentication, not build signing.

Apple's authoritative references:
- [App Store Connect API and team/individual key scope](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api/)
- [Role permissions](https://developer.apple.com/help/app-store-connect/reference/role-permissions/)
- [List apps, including filter[bundleId]](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-apps)
- [JWT claims, lifetime and request scope](https://developer.apple.com/documentation/appstoreconnectapi/generating-tokens-for-api-requests)

## Owner checklist: identity and responsibilities

Complete this independently of Google. Store names/roles, dates and evidence references,
not secrets or live pairing links, in the team's restricted operational record.

- [ ] Named Apple owner and backup: **pending**. Record Account Holder contact, Apple
  Developer Program organization/team ID, membership status/renewal owner and recovery contact.
  Confirm the owner belongs to the intended team; an Apple login alone is not membership.
- [ ] In Apple Developer **Certificates, Identifiers & Profiles → Identifiers**, select
  the intended team and search for the exact existing Bundle ID `app.agenteasel.mobile`.
  Record the owning team and identifier evidence. Do not register a duplicate if absent.
- [ ] In **App Store Connect → My Apps**, select that same team and find the existing app.
  Check **App Information → Bundle ID** is exactly `app.agenteasel.mobile`; record its
  numeric Apple app ID in the restricted record. The Developer identifier and App Store
  Connect app record are separate registrations; confirm both. If either is absent,
  mismatched, transferred or inaccessible, stop and resolve ownership with the Account Holder,
  without creating a replacement.
- [ ] In **Users and Access**, confirm the named owner's invitation is accepted, role and
  intended-app access. Record any missing agreements/API access requiring the Account Holder.
  Separately confirm the selected team key's Sales role and explicitly accept all-app/reporting
  scope. An Account Holder/Admin manages team API keys; that is not the role of the runtime key.
- [ ] Distribution certificate custodian and backup: **pending**. Record existing certificate
  identity/expiry, protected private-key custody reference, renewal and revocation responsibility.
  Do not put a certificate private key into this preflight environment.
- [ ] Provisioning owner and backup: **pending**. Record who maintains distribution profiles,
  matching team/Bundle ID/entitlements, expiry checks and recovery. No profiles are needed here.
- [ ] TestFlight internal group and owner: **pending**. Record the intended existing group,
  membership maintenance, intended-app access and who verifies tester eligibility. This
  preflight does not create a group, invite testers or upload a build.
- [ ] Rotation/revocation owner and backup: **pending**. Record the credential vault reference,
  rotation schedule and incident contact. Never record private key contents or JWTs in GitHub.
- [ ] Recovery owner and backup: **pending**. Record Account Holder escalation, loss-of-access
  recovery, Apple support route, and how the backup regains approved repository/environment access.

## Required GitHub protection (owner setup, not performed here)

Use the dedicated environment **`apple-store-access`**, not `mobile-release` or a Google
environment. Configure and verify protections **before adding credentials**:

1. Require approval by the named Apple release owner/backup, enable **Prevent self-review**,
   and disable administrator bypass of environment protection rules. Use a repository/plan
   that supports these protections; do not provision secrets if they cannot be enforced.
2. Set **Deployment branches and tags → Selected branches and tags**, with a **branch**
   rule matching only `main`. No tag rules, wildcard rules, “All branches”, or the generic
   “Protected branches only” option (other protected branches must not get credentials).
   This environment-side main restriction is essential: a modified branch workflow can
   remove YAML guards, but must still be denied the environment.
3. Keep `main` protected by required review/checks and restrict who can change workflows,
   the preflight script, environment settings and required reviewer membership. Reviewers
   approve the dispatch commit, not whatever `main` points to later.
4. The workflow uses a fresh GitHub-hosted **`ubuntu-24.04`** runner, pinned actions,
   no dependency install, no downloaded PR artifacts, no cached code and no persisted checkout
   token. Do not move the credentialed job to a shared persistent/self-hosted phone runner.
   The job only needs `contents: read`; no write, OIDC or signing permissions.
5. Add **environment-only secrets** `APPLE_KEY_ID` (10-character key ID), `APPLE_ISSUER_ID`
   (team issuer UUID), and `APPLE_PRIVATE_KEY` (complete multiline downloaded P-256 `.p8`
   private key, real newlines). The Account Holder/Admin owns key provisioning and role
   verification. Store the one-time key download in approved custody. Do not put these in
   repository/organization secrets, variables, dispatch inputs, local fixtures or PR jobs.
6. Record reviewer names, prevention/bypass settings, the exact branch rule, runner choice,
   secret **names only**, verifier and date. Recheck after changes to repository visibility,
   plan, environment settings or personnel.

Protection verification, to be performed by the owner in a separate authorized session:
- [ ] Review the environment UI/settings (or read-only settings API) and retain redacted
  evidence of required reviewers, self-review prevention, no bypass and the branch-only `main` rule.
- [ ] Confirm no repository/organization copy of the Apple credentials is exposed to PR jobs.
- [ ] Verify a non-main branch/tag cannot deploy to `apple-store-access`, even if workflow
  guards were removed. Use a credential-free protection probe if execution evidence is needed;
  never dispatch altered untrusted code with Apple credentials.
- [ ] Verify a main dispatch pauses for a different authorized reviewer before the protected
  job starts; reject unexpected runs. A missing environment or missing approval rule is
  misconfiguration, not permission to proceed. The workflow does not audit GitHub settings.

The YAML accepts only manual dispatch. An unprivileged source job rejects non-main runs;
the environment job also checks event/ref, checks out the **dispatch `github.sha`**, and
the CLI checks event/ref/SHA again. These guards supplement, not replace, environment
protection. Existing [phone journeys](../.github/workflows/phone-journeys.yml) remain
credential-free. The [manual mobile release workflow](../.github/workflows/mobile-release.yml)
already freezes a main dispatch SHA and uses an approval environment for build-number
allocation; this Apple workflow follows the immutable-source/pinned-action pattern but is
independent, read-only and does not inherit its write permissions or credentials.

## Separate live verification and recovery

After configuration is verified and live verification is explicitly authorized, dispatch
**Apple Store Access Preflight** from **main**. Check the run's immutable commit, then have
a different approved reviewer authorize its environment job. There are no credential or
target inputs. Record run URL, dispatch SHA, date, reviewer and redacted result separately
from offline test evidence. A later main commit does not change the checked-out source.

The job emits only a fixed diagnostic and dispatch SHA in its summary. It never prints
the token, key, issuer, returned app ID, response bodies, headers or underlying exceptions.
Do not enable shell tracing, dump the environment or attach raw responses.

| Outcome | Owner action |
| --- | --- |
| `verified` | Record read access only; independently complete signing/tester/owner confirmations. |
| `untrusted_dispatch` | Use a reviewed manual main dispatch; do not loosen protection. |
| `missing_credentials` | Check all three environment secret names and approved provisioning. |
| `invalid_credentials` | Check team key ID/issuer formatting and full P-256 private key; individual keys do not use this contract. |
| `authentication_failed` (401) | Check key/issuer pairing, revocation, key replacement and runner clock. |
| `authorization_failed` (403) | Confirm API access, intended team and Sales role with the Account Holder; do not escalate to Admin to bypass the failure. |
| `app_missing` | Check team, transfer history, existing registration and visibility; an empty list is not proof the identifier is free. |
| `app_mismatch` | Resolve team/identifier mismatch; do not create another record. |
| `malformed_response` | Check Apple service/API contract; do not treat malformed JSON or app data as access evidence. |
| `network_failed` | Check DNS/TLS/connectivity or timeout and retry manually. No credential details are logged. |
| `request_failed` | Check the reported HTTP status and Apple status; for throttling/server errors wait and retry manually. 404 is not proof of ownership. |

For planned rotation, the key custodian provisions a replacement with the same Sales role,
updates only the three protected environment secrets as needed, and obtains an approved
preflight before revoking the old key. Record dates and custodians, never key contents.
Apple team-key roles cannot be edited; a changed role requires a replacement key.
For compromise, revoke immediately in **Users and Access → Integrations → Team Keys**,
stop/reject pending jobs, rotate the environment secrets and investigate access before
re-verification. Revoked keys cannot be restored; rollback means an approved replacement,
not restoring a revoked secret. A lost private key cannot be downloaded again.

Until that authorized live run and owner sign-offs are recorded, Apple readiness remains
**pending**, regardless of Google status.
