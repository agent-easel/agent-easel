# AgentEasel mobile store listings

English (US) listing drafts for [#902](https://github.com/agent-easel/agent-easel/issues/902), part of [#836](https://github.com/agent-easel/agent-easel/issues/836). Both mobile builds use `app.agenteasel.mobile`. Use the desktop versions recorded for the specific [mobile release candidate](../release.md#mobile-release-candidates).

## Apple App Store

| Field | Draft |
| --- | --- |
| Name | AgentEasel |
| Subtitle | Follow your agent Runs |
| Primary category | Productivity (confirm in App Store Connect) |
| Keywords | agents,workflow,automation,run,inbox,developer,desktop,progress |
| Marketing URL | https://agenteasel.app/ |
| Support URL | https://agenteasel.app/support |
| Privacy Policy URL | https://agenteasel.app/privacy |

**Description**

AgentEasel for iPhone and iPad is a companion to AgentEasel for macOS. You need AgentEasel running on an Apple silicon Mac, a network route from your mobile device to that Mac, and approval on the Mac to pair. For agent work, configure T3 Code on the Mac.

Open the Inbox to see which Runs need you, which are working, and which have new results. Open a Run to follow its progress and read the result. If it needs input, use Open in T3 Code when available to continue outside AgentEasel. Use Runs to find earlier work by title, Flow, or Run number.

Choose a Flow on your paired computer, enter a prompt, attach any images you want to include, and start a Run. The work runs on the computer while you follow it on your phone or tablet.

Name and subtitle each allow 30 characters. Description allows 4,000 characters, and keywords allow 100 bytes. [Apple platform version information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/)

## Google Play

| Field | Draft |
| --- | --- |
| App name | AgentEasel |
| Short description | Follow agent Runs on Android. Requires AgentEasel for macOS. |
| Category | Productivity |
| Developer website/support URL | https://agenteasel.app/support |
| Privacy policy URL | https://agenteasel.app/privacy |
| Required support email | Owner to supply and verify |

**Full description**

AgentEasel for Android connects to AgentEasel on your Mac. You need AgentEasel running on an Apple silicon Mac, a network route from your Android device to that Mac, and approval on the Mac to pair. For agent work, configure T3 Code on the Mac.

See Runs that need your attention, are working, or have a new result in the Inbox. Open a Run to read its progress and result. For Runs that need input, look for Open in T3 Code. When available, this link takes you outside AgentEasel. Find earlier Runs by title, Flow, or Run number.

Choose a Flow on your paired Mac, enter a prompt, attach any images you want to include, and start a Run. Your Mac runs the work, and you can follow it on Android.

Play limits these fields to 30, 80 and 4,000 characters respectively. [Create and set up your app](https://support.google.com/googleplay/android-developer/answer/9859152)

## Public links and privacy policy

The support and privacy URLs above are proposed destinations. The landing repository currently has neither route. Before release, the owner must publish the approved pages, verify anonymous HTTPS access in a fresh browser, and supply a monitored contact on the support page and in Play Console. The support page should include the Mac requirement, pairing and network troubleshooting, and a private contact route for sensitive support requests. The [desktop download site](https://agenteasel.app/) is the marketing destination.

Use the [privacy draft and disclosure worksheet](privacy.md) to prepare the public policy and both store forms. Check that the release build links to the published policy from inside the app. No in-app policy link was identified in the current source.

### Support page draft

**AgentEasel mobile support**

Contact [monitored support email] for private help.

AgentEasel mobile requires AgentEasel running on an Apple silicon Mac. Get the desktop app from the [AgentEasel website](https://agenteasel.app/).

1. On the Mac, open **Settings → Devices & access**. Turn on **Allow approved devices on my LAN or tailnet**. Remote access is off by default. Wait for an HTTPS address and certificate fingerprint to appear.
2. With a camera, choose **Pair a phone** on the Mac and **Scan pairing code** on the phone. Scan the QR code.
3. Without a camera, choose **Enter address** on the phone. Type a reachable **Address** from Devices & access, including `https://` and the port, then tap **Continue**. Compare every character shown under **Compare the certificate** with **CA fingerprint** or **Fingerprint** on the Mac. Tap **Fingerprints match** only if they agree. If they differ, tap **Cancel** and check the address.
4. For either method, wait for the phone to ask for approval. Match the phone label to its request in **Devices & access** and choose **Approve** on the Mac.

If your phone cannot connect, check that AgentEasel is running and that the phone can reach your Mac on your network. On iPhone or iPad, check the Local Network permission in Settings. If the pairing code expired, generate a fresh one on the Mac. To remove an approved device, revoke its access in Devices & access.

For private help, use the support contact shown on this page. Include the phone OS, mobile and desktop app versions, and the steps leading to the issue. Keep pairing codes, access links and Run contents out of your report.

## Screenshots and other assets

See the [capture manifest](screenshots/README.md) for what is available and the upload order. Pairing screens are supplemental. Lead with the Inbox and Run detail so reviewers see the app in use.

- **Apple** requires one to ten screenshots per device class. Supply a Dynamic Island medium-display iPhone set and a 13-inch iPad set because the target declares both device families. Use exact accepted pixel sizes and opaque PNG or JPEG. Check the iPhone Duo requirement against the release SDK and submission date. Apple lists it from April 2027 for builds using the iOS 27.1 SDK or later. [Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/)
- **Google** requires at least two screenshots overall. Upload at most eight for a device type, as JPEG or 24-bit opaque PNG, with sides between 320 and 3840 pixels and the longer side at most twice the shorter. For promotional eligibility Google asks apps for at least four high-resolution screenshots at 9:16 or 16:9. Use genuine captures that meet that ratio if pursuing this placement. Check tablet assets against the device catalog and large-screen placements. Use the separate [512 × 512 store icon](google-play/store-icon.png) and [1024 × 500 feature graphic](google-play/feature-graphic.png). [Play preview assets](https://support.google.com/googleplay/android-developer/answer/9866151)

## Private review and release qualification

| Platform | Private review channel | Owner checks |
| --- | --- | --- |
| Apple | App Store Connect → version → App Review Information, including Notes and any applicable sign-in fields. For external TestFlight, supply access separately in TestFlight Test Information and plan for Beta App Review. | Verify Developer Program membership, agreements, app record, rights, signed build and provisioning, export compliance, age rating, territories and applicable trader information. Record the approved candidate and physical TestFlight install. Internal testers must be eligible App Store Connect users with access to the app. |
| Google | Play Console → App content → App access. Declare restricted functionality and provide access instructions for all gated screens. | Confirm account identity/type/date, device verification if required, package ownership, policy and content declarations, production access, signed AAB and Play App Signing. The local APK uses debug signing. Personal accounts created after November 13, 2023 need a closed test with at least 12 continuously opted-in testers for 14 days, then must apply for production access. Internal testing alone cannot satisfy that gate. |

Follow [host preparation](../mobile-reviewer-demo.md#prepare-one-computer-per-reviewer) for each reviewer. Provide the [private walkthrough](../mobile-reviewer-demo.md#private-reviewer-walkthrough), a working private contact and access to the prepared computer through the channel above. Keep access details and pairing material out of public metadata and screenshots.

The iOS 27.0 Release simulator journey passed with a fresh install and the restricted demo over loopback. The app opened the one-use link, waited for approval, reached Inbox automatically and displayed the sample Run result. Separate gateway tests covered renewal, shutdown and restart. Before submission, have an independent tester follow only the walkthrough on each physical platform. Record camera pairing over the test LAN, Inbox, sample Run, expiry, renewal, disconnect and reset. Confirm each store can use the prepared computer and accepts the read-only sample. If reviewers cannot reach it or need access to additional features, resolve that with the store before submitting.

Source configuration targets iOS 16 and Android API 36 (minimum API 26). Apple currently requires Xcode 26 or later with an iOS 26 SDK or later, and a deployment target of at least iOS 13. Google currently requires API 36 for new phone apps. Confirm 16 KiB page-size support on the Google Play bundle and its native libraries. Verify the signed candidate and current store checks independently of local captures. [Apple upcoming requirements](https://developer.apple.com/support/upcoming-requirements/) · [Google target API](https://support.google.com/googleplay/android-developer/answer/11926878) · [Android page sizes](https://developer.android.com/guide/practices/page-sizes)

[Apple App Review guidelines](https://developer.apple.com/app-store/review/guidelines/) · [TestFlight test information](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-test-information/) · [Apple account checklist](../apple-store-access.md) · [Play App content](https://support.google.com/googleplay/android-developer/answer/9859455) · [Play personal-account testing](https://support.google.com/googleplay/android-developer/answer/14151465) · [Google account checklist](../google-play-preflight.md)
