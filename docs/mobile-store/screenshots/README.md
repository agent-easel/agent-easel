# Store screenshots

These images show the mobile app running against the existing isolated [phone world](../../../tests/support/phone-world-host.ts). The fixture uses a temporary AgentEasel home and controlled workers with synthetic Runs. The displayed project, questions and results are illustrative.

## Google Play phone

All four captures are opaque 1080 × 1920 PNGs from a dedicated Android 17 emulator, using the local Release APK and the existing app UI. Upload in this order.

1. [Inbox](android-phone-inbox.png) — Needs you, Working and New results.
2. [Run progress](android-phone-run.png) — the completed worker in “Clearer onboarding copy.”
3. [Run result](android-phone-result.png) — the synthetic result and concluding outcome.
4. [Runs](android-phone-runs.png) — recent Runs across four states.

## Apple App Store

[Inbox](ios-iphone-inbox.png) is the medium-display iPhone 18 Pro capture, a 1206 × 2622 PNG from iOS 27.0 using the local simulator Release build.

The optional large-display iPhone 18 Pro Max set uses opaque 1320 × 2868 PNGs from the same build and OS. Upload [Inbox](ios-iphone-large-inbox.png) followed by [Run progress](ios-iphone-large-run.png).

The required 13-inch iPad capture is pending. The simulator eventually booted, but the Release build was interrupted and the device hub timed out on retry. Before submission, build the matching Release candidate, install it on a fresh 13-inch simulator and pair with the isolated phone world. Capture Inbox at native 2064 × 2752 or 2048 × 2732 and verify the opaque image in App Store Connect. Keep QR codes, pairing links, server addresses and fingerprints out of the captures.

[App Store specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) · [Play preview requirements](https://support.google.com/googleplay/android-developer/answer/9866151)
