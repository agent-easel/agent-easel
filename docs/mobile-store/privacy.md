# Mobile privacy policy draft and disclosure worksheet

## Public policy draft

**AgentEasel mobile privacy policy**

Effective [date]. Published by [legal publisher name]. For privacy questions or requests, contact [monitored privacy email].

AgentEasel mobile connects to an AgentEasel computer you select. Pairing uses connection information, a device label and an access credential. The phone stores the credential in platform-protected storage. The paired computer stores approval information and can revoke access.

The app retrieves information about Runs and available workflows from the paired computer. The phone keeps recent Run information and viewed status so you can check previously loaded information when the computer is unreachable. When you start a Run or respond to a prompt, the app sends your input and any images you choose to attach to the paired computer. That computer stores Run records and can pass inputs to the agent tools you configure. Those tools and their providers may have separate privacy practices.

The camera scans the pairing code shown on the computer. You can paste a pairing link instead. On iOS, Local Network access lets the phone reach the paired computer on your network. The app uses your device's system picker to open images you select for a Run.

To remove the connection from your phone, use Disconnect. To withdraw a device's access on the computer, revoke it in the desktop connection settings. Disconnecting does not delete Runs or attachments on the computer. For help with locally stored information, retention or deletion requests, use the contact on the AgentEasel support page.

## Publisher checklist (internal)

Before publishing, replace the bracketed fields, link the approved support page and confirm retention and deletion practices, backup behavior, third-party disclosures and any public demo operations. Include the confirmed practices in the public policy. Keep this checklist and the worksheet out of the published page.

## Source-based disclosure worksheet

| Data or permission | Observed app behavior | Disclosure to verify |
| --- | --- | --- |
| Camera and clipboard | QR scanner decodes the desktop pairing payload. Pasting reads a link the user chooses to supply. Camera prompts explain pairing. | Explain optional camera access in both listings' review materials. Verify other diagnostics never retain frames or pairing payloads. |
| Network and pairing | iOS declares Local Network access and Bonjour service `_nitroui._tcp`. Android declares Internet and Camera permissions. Pairing and authenticated requests use the app's native pinned HTTPS connection. Origin, device label and approval/request state are used to establish and manage access. The phone holds credentials in iOS Keychain or Android Keystore-protected storage. | Review device identifier/device label, authentication and network metadata for App Functionality. Confirm the publisher or SDKs cannot retain these on ordinary installs, and assess separately for any publisher-operated service. Do not equate transport pinning with end-to-end encryption across agent providers. |
| Runs, prompts, replies, results and images | The phone reads Run data and sends user actions to the paired desktop. User-entered text and selected images can persist as Run records there. The system picker grants access to chosen images. | Candidate categories include Other User Content, Photos or Videos as applicable to still images, and identifiers if stored with access records. For Play, classify transfers off-device and determine whether any sharing exception applies to a user-initiated transfer. Confirm downstream agent providers, retention, linked status, purpose and whether any transfer is optional. |
| Offline data | Run lists, recent Run details and viewed markers are stored on the phone and scoped to the current pairing. Android disables app backup in the main manifest. Credential storage and content cache have different controls. | On-device-only processing is not reportable collection in either store. Verify cache deletion on disconnect, Apple backup handling and desktop retention independently. |
| Ads, analytics and accounts | The inspected mobile features pair to a desktop and have no app account signup or advertising flow. Device approval is distinct from a publisher account. | Inspect the exact signed binary and its dependencies for tracking, ads, crash reporting, required-reason APIs and SDK privacy manifests. Check Play's deletion declarations and Apple account-deletion rules against actual release behavior. |

Apple's collection analysis considers off-device transfer with access by the developer or third-party partners beyond real-time servicing. Play starts with transfers off the device and separately asks about collection, sharing and ephemeral processing. A user-controlled desktop, a publisher-run review service and third-party agent tooling can have different answers. The owner must finalize each form based on all shipped configurations and SDK behavior. Source review alone does not establish a “Data Not Collected” or “No data collected” declaration.

[Apple App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/) · [Google Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) · [Google User Data policy](https://support.google.com/googleplay/android-developer/answer/10144311)
