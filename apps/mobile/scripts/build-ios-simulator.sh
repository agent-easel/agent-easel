#!/bin/sh
# Builds the Release simulator app that the iOS e2e target installs.
#
# The NitroUI CLI builds with CODE_SIGNING_ALLOWED=NO, which leaves only the linker's signature
# and no sealed resources. SpringBoard then refuses to read LaunchScreen.storyboard ("Security
# error -67056") and shows a black launch screen, so the bundle is signed ad hoc afterwards.
set -eu
cd "$(dirname "$0")/.."
nitro-ui ios --build-only --release
codesign --force --sign - --timestamp=none .nitro/build/Build/Products/Release-iphonesimulator/NitroUI.app
