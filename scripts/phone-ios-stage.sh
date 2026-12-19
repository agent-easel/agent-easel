#!/bin/bash
set -eu
app_path="apps/mobile/.nitro/build/Build/Products/Release-iphonesimulator/NitroUI.app"
xcrun simctl install "$E2E_IOS_DEVICE" "$app_path"

# Only the New Run shard needs a photo. The journey validates both its device and its digest.
if [[ "$IMPORT_PHOTO" == true ]]; then
  photo="$RUNNER_TEMP/phone-photo.png"
  node --conditions=factory-source tests/support/phone-gallery.ts "$photo"
  xcrun simctl addmedia "$E2E_IOS_DEVICE" "$photo"
  digest=$(shasum -a 256 "$photo" | cut -d ' ' -f 1)
  echo "E2E_IOS_GALLERY_PHOTO=$E2E_IOS_DEVICE:$digest" >> "$GITHUB_ENV"
fi
