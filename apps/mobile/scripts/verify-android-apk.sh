#!/bin/bash
set -euo pipefail

apk=$1
unzip -tq "$apk"
signer=$(keytool -exportcert -alias androiddebugkey -keystore apps/mobile/android/app/debug.keystore \
  -storepass android | shasum -a 256 | cut -d ' ' -f 1)
apksigner verify --print-certs "$apk" | grep -Fx "Signer #1 certificate SHA-256 digest: $signer"
manifest=$(aapt dump badging "$apk")
grep "^package: name='app.agenteasel.mobile' " <<< "$manifest"
grep -Fx "native-code: 'x86_64'" <<< "$manifest"
for entry in classes.dex assets/main.js lib/x86_64/libNitroUIRuntime.so; do
  test "$(unzip -p "$apk" "$entry" | wc -c)" -gt 0
done
