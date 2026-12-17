# Google Play read-only preflight and owner checklist

Implements [#845](https://github.com/agent-easel/agent-easel/issues/845), part of [#835](https://github.com/agent-easel/agent-easel/issues/835). Google is independent of Apple readiness.

## Current status

The Google account does not exist yet. Account setup, developer/package ownership, credentials, protected-environment configuration, owner confirmations and **all live verification are pending**. Only offline configuration and tests are prepared. No account, app record, Google/GitHub environment, provider credential, upload/signing key or tester list was created by this work (tests generate disposable local keys); no live credentials were read, builds signed or artifacts uploaded/published.

Intended Android package: `app.agenteasel.mobile`. Do not infer availability or ownership from an empty search, an API failure or this document. Keep owner names, non-secret record identifiers and dated confirmations in the organization's restricted release inventory; never put credential values, private keys, tester addresses or opt-in links in issues or CI evidence.

## What this probe does (and does not prove)

The manual [workflow](../.github/workflows/google-play-preflight.yml) runs the dependency-free [probe](../scripts/google-play-preflight.mjs) from the exact dispatch `github.sha`, not the moving main tip at approval time.

1. Validate all four environment settings locally. The package must equal the intended package. Compare the JSON service-account email and project ID with the separately configured expected values, and require the user-managed email's project (`NAME@PROJECT_ID.iam.gserviceaccount.com`) to match that project ID; validate a service-account RSA key and Google's fixed token URI. Observable mismatches stop before any network request, without printing identity values.
2. Obtain an ephemeral OAuth token with an RS256 JWT assertion at `POST https://oauth2.googleapis.com/token`. The JWT has `iss`, `iat`, `exp` (one hour), the fixed audience and only `https://www.googleapis.com/auth/androidpublisher`; no delegated user (`sub`). **Token acquisition is authentication, not a Play store write or evidence of package access.** Signing this authentication assertion is not signing an app build.
3. Make exactly one Play request: `GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/app.agenteasel.mobile/deviceTierConfigs?pageSize=1`, without a body. Do not follow pagination; one valid page, including `{}` or an empty list, is sufficient. No device-tier configuration is created.

Only documented HTTP 200 responses with usable token/list shapes count as success. The list validator permits omitted list/pagination fields and empty lists, but rejects unrelated fields and malformed configurations (including missing/non-int64 output IDs or incorrectly typed nested fields). Invalid responses produce a redacted diagnostic, never the response body. The result `package-read-confirmed` means Google's endpoint accepted that credential for this package's device-tier list at that time. An empty list does not mean the app is missing or that device targeting needs setup. The endpoint does not return the package name or developer ID as an ownership attestation.

The JSON email/project comparison catches configuration mistakes; it is not an independent Cloud ownership audit or token introspection. Google validates the assertion at authentication time. The GET cannot establish the intended legal developer account, full app ownership, absence of excessive permissions, signing-key custody, Play App Signing enrollment, tester configuration, artifact state, upload capability or permission to release. Those require owner confirmation and later separately authorized checks. Success is **not release readiness**.

There is no generic `applications.get` in the Android Publisher `applications` resource. `edits.insert` creates an edit (and may invalidate an existing one); inserting then deleting an edit is not read-only. This workflow never uses edits, production reviews, uploads, tracks, account/user management or any other store write.

### Permissions and app-state limits

Google's method reference requires the `androidpublisher` OAuth scope; there is no narrower scope documented for this method. Restrict actual capabilities in Play Console instead:

- Use a dedicated preflight service account, not a developer's personal credential or a future upload/release identity.
- Invite only that service-account email with **app-level `View app information (read-only)`** for `app.agenteasel.mobile`. Avoid account-wide access. Do not grant admin, edit/delete draft, manage store presence, financial, reviews-reply, testing-track, tester-management or production-release permissions to this identity.
- This is the intended least-privilege permission configuration, **not yet live-verified**. The device-tier method reference does not specify a finer Play Console permission mapping or guarantee behavior for an app with no first artifact. Confirm the read-only grant and supported app state with Google/Play Console when the account exists. If it returns 403/404, investigate; do not grant edit/release permissions or create a device-tier config just to turn the probe green.
- API enablement, accepted service identity/invitation, grant expiry, package visibility and app-state behavior remain pending. A 404 can mean absent/inaccessible package or unsupported state; it is not a registration lookup or permission to register the name.

Google's [Edits guide](https://developers.google.com/android-publisher/edits) says the Publishing API Edits flow requires an existing app with at least one APK uploaded through Play Console. Record the current first-artifact requirement and app state with the owner before any future Edits automation. That is a prerequisite for **Edits**, not a reason to insert an edit or upload an artifact during this GET preflight. Modern bundle/initial Console setup details must be confirmed for the eventual app. No first upload is authorized here.

## Protected GitHub setup — owner action, pending

Do not run a credentialed probe until an administrator and a second reviewer have verified these settings. This work does not create or alter environments.

1. Create a distinct environment named exactly **`google-play-preflight`**, separate from Apple, `mobile-release` and phone journey jobs.
2. Under **Deployment branches and tags**, choose **Selected branches and tags**, with exactly one **Branch** rule `main` and **no Tag rules**. Do not choose “No restriction” or merely “Protected branches only”: the latter can admit other protected branches (or every branch if none is protected).
3. Add named required reviewers responsible for Google credentials, enable **Prevent self-review**, and disable **Allow administrators to bypass configured protection rules**. Confirm the repository's GitHub plan actually supports these controls. If it does not, leave credentials absent until equivalent protection is available.
4. Verify those environment-side settings before adding the secret. YAML event/ref guards are not enough: a workflow dispatched from a malicious feature ref could remove its own guards and reference the same environment. The environment's required `main`-only branch policy and independent approval are the security boundary. Protect/review changes to main, this workflow, the probe and its setup inputs.
5. Use the workflow's fresh GitHub-hosted `ubuntu-24.04` runner as the trusted runner. It checks out only the event SHA with persisted Git credentials disabled, uses SHA-pinned checkout/Node actions, installs no project dependencies, restores no PR caches and downloads no PR artifacts. Do not move it to a persistent runner used by untrusted jobs. Restrict runner egress to necessary GitHub/action/Node setup endpoints and the two fixed Google HTTPS hosts where supported.
6. Add the following only to that protected environment, after the owner has confirmed the identity. Never duplicate the secret into repository/organization scope, Apple environments, reusable phone workflows or PR jobs:

| Kind | Name | Value / status |
| --- | --- | --- |
| Secret | `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Dedicated service-account JSON key; pending. Expected fields: `type`, `project_id`, `client_email`, `private_key_id`, `private_key`, `token_uri`. |
| Variable | `GOOGLE_PLAY_EXPECTED_SERVICE_ACCOUNT` | Owner-confirmed exact service-account email; pending. |
| Variable | `GOOGLE_PLAY_EXPECTED_PROJECT_ID` | Owner-confirmed Cloud project ID, not numeric project number; pending. |
| Variable | `GOOGLE_PLAY_PACKAGE_NAME` | `app.agenteasel.mobile`; owner registration confirmation pending. |

This implementation supports service-account JSON keys only. It does not silently use developer/ambient credentials, arbitrary token endpoints or workload identity federation. No GitHub OIDC token, signing keystore or GitHub write permission is needed. A future keyless authentication change needs its own review.

### Verify the protection before credential use

Pending owner/administrator verification record:

- [ ] Record environment name, exact branch/tag policies, reviewer identities, self-review prevention, bypass setting and date, with redacted evidence.
- [ ] With credentials still absent, verify a main dispatch pauses for an independent reviewer **before checkout or the probe executes**. Reject it, or approve an explicitly credential-free run and confirm `configuration-missing`.
- [ ] Verify non-main branch and tag dispatches fail the unprivileged guard; the protected job must not start. Separately inspect the environment policy to confirm even a changed workflow on an untrusted ref cannot gain the environment. The guard test alone cannot prove that policy.
- [ ] Confirm phone PR/emulator jobs have no Google environment or credentials and no secrets inheritance. Do not change their permission model to enable this workflow.
- [ ] Add the scoped credential only after those checks. Review the dispatch SHA and changes since the last approved run before every approval. Dispatch **Google Play Preflight** with ref `main`; there are no inputs or alternate checkout refs.
- [ ] Capture the run URL, event SHA, stage/code, HTTP status if present, date and owner confirmation in the restricted inventory. Never capture the token, assertion, key, API response body or tester data. A successful GET still leaves the owner checklist below outstanding.

GitHub can auto-create an unprotected environment when a workflow references an unknown name. The script cannot validate environment protection or prevent an administrator from mis-scoping credentials; it fails on missing configuration, not missing protection. Never populate an auto-created environment before applying and verifying the required settings.

## Outcomes and redacted diagnostics

The command emits one JSON result with `ok`, `stage`, `code`, corrective `message`, and `httpStatus` for HTTP failures. Exit 0 means only `package-read-confirmed`; every failure exits 1. Stages are `configuration`, `authentication`, `package-read`. Earlier success never masks a later failure. Requests have a 10-second deadline each, including body consumption, no redirects and no automatic retries.

| Code | Interpretation and owner action |
| --- | --- |
| `configuration-missing` | Set the named missing environment fields. The future account being absent is expected today. No network request was made. |
| `configuration-invalid` | Validate the downloaded service-account JSON, RSA key (at least 2048 bits), fixed token URI, expected email/project syntax. Do not echo values while debugging. No network request was made. |
| `identity-mismatch` | Email, project or intended package differs. Reconcile against the owner's inventory; never overwrite expected identity just to make the probe pass. No network request was made. |
| `authentication-failed` | Token exchange 400/401 or GET 401. Check key revocation/expiry, service-account state, scope and clock skew. No package read follows a failed token exchange. |
| `authorization-failed` | HTTP 403. Check API enablement, invitation/grants/expiry, intended package and Cloud policy. Raw provider reasons are omitted, so the owner must inspect the consoles securely. Do not broaden to store-write permissions. |
| `package-unavailable` | GET 404. Check selected developer account, package registration/visibility and app state. Ambiguous; not proof of name availability. |
| `provider-http-failed` | Other HTTP failure, including 429/5xx. Check status, service health, enablement and quota before a deliberate retry. |
| `provider-response-invalid` | Unexpected success status, malformed JSON or unusable token/list response. No access claim; check the current documented contract. |
| `network-failed` / `timeout` | Check runner DNS, TLS, allowed egress and provider health. Nothing is retried or written to Play. |
| `package-read-confirmed` | Valid HTTP 200 package list response; only the narrow access claim above. |

Provider bodies, exceptions, credentials, derived tokens/assertions and returned configuration contents are never printed or saved. Do not add `set -x`, HTTP tracing, environment dumps, token introspection logging or secret artifacts to diagnose a run. Keep credentials and key material out of workflow outputs and caches.

## Google owner checklist — all pending

This is a plan for later authorized owner work, not permission for this implementation to create accounts/records, sign, upload or publish.

- [ ] **Existing-registration lookup:** inspect the organization's existing Play developer accounts and app inventory for the exact package before creating any new developer account or app. Have former owners/admins confirm inaccessible or transferred apps. A public Play search can supplement but cannot prove absence (draft/private apps are not public). Escalate a conflict to the existing owner/Google; do not create a duplicate record.
- [ ] **Developer ownership:** record the legal organization, developer account ID, verified owner and backup administrator, account verification/2-Step Verification, recovery method and recovery custodian. Explicitly confirm whether a new account is needed after the lookup.
- [ ] **Package ownership:** record the actual Play package/app record and owning developer account, transfer history if any, Android package-name verification requirements, and a dated exact-match confirmation for `app.agenteasel.mobile`. These cannot be learned from the device-tier response.
- [ ] **API and service identity:** identify the intended Cloud project and owners, enable the Google Play Developer API, then create/choose the dedicated service account and invite its exact email in Play Console with the app-only read grant above. Google no longer requires linking the developer account to the Cloud project. Cloud IAM roles alone do not grant Play access; do not apply the billing/financial permissions from unrelated Billing API examples.
- [ ] **Least-privilege live check:** record effective Play permissions (including inherited/account-wide grants), expiry and app state. Confirm a credential-free protection test, then approve one GET preflight when authorized. Record the narrow result, not a blanket readiness approval. If pre-first-upload GET access is unavailable, record that blocker; do not upload or mutate an edit here.
- [ ] **Upload-key custody:** name a primary and backup custodian and restricted secret-manager location for the future upload keystore, alias and passwords; record the public certificate fingerprint separately. Keep it separate from the API credential and out of this environment. Establish encrypted backup, access audit and recovery drill. Generating/exporting private keys or signing a build is future work.
- [ ] **Play App Signing:** confirm eventual enrollment/terms with the account owner, distinguish Google's app signing key from the locally held upload key, and record public signing/upload certificate fingerprints. Document Google's upload-key reset route for loss/compromise and app-signing-key upgrade/recovery constraints; do not assume resetting an upload key replaces the app signing key.
- [ ] **Internal testers:** name the owner/backup of the internal-testing email list or Google Group, restricted roster location, membership/consent process and feedback channel. Later verify the correct app/track, tester access and opt-in flow without publishing here. The preflight identity does not need tester-management permissions.
- [ ] **Rotation:** name the service-key owner, rotation cadence and incident contact. When separately authorized, replace the environment key through the protected setup, approve a read-only check, revoke the superseded key and confirm recovery. Rotate the API credential independently of the upload key and Play App Signing.
- [ ] **Recovery:** document loss of account/admin access (backup admin and Google recovery), leaked service keys (revoke/disable, audit, replace), compromised upload keys (Google reset), signing-key incidents (Google-supported upgrade/support) and developer-account/app transfers (reconfirm grants, expected identity and package). Keep secret material in the vault, not this checklist.

## Offline verification

Run `node --test scripts/google-play-preflight*.test.mjs` and `pnpm check:static`. The tests use a newly generated disposable RSA key and injected HTTP responses, never real Google credentials or network access. They cover authentication assertion construction, the exact non-edit package GET, empty-list success, configuration/identity failures, authorization/provider failures, response validation, bounded header/body waits, redaction, CLI failure status and workflow isolation. They do **not** prove GitHub environment configuration or Google permission/app-state behavior; those remain pending owner checks.

## Authoritative references

Checked 2026-12-17; recheck before live setup:

- [Google API setup, enablement and Play service-account invitation](https://developers.google.com/android-publisher/getting_started)
- [Device-tier list method, HTTP GET, empty body, response and OAuth scope](https://developers.google.com/android-publisher/api-ref/rest/v3/applications.deviceTierConfigs/list)
- [Applications resource (no generic GET)](https://developers.google.com/android-publisher/api-ref/rest/v3/applications)
- [Google service-account OAuth JWT and token exchange](https://developers.google.com/identity/protocols/oauth2/service-account)
- [Edits lifecycle and first-upload prerequisite](https://developers.google.com/android-publisher/edits)
- [Play Console app/account permission definitions](https://support.google.com/googleplay/android-developer/answer/9844686?hl=en)
- [Play App Signing, upload keys and reset](https://support.google.com/googleplay/android-developer/answer/9842756?hl=en)
- [Internal testing and tester lists](https://support.google.com/googleplay/android-developer/answer/9845334?hl=en)
- [GitHub environment branch/tag restrictions, required reviewers and secret availability](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
