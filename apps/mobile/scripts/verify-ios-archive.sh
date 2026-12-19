#!/bin/sh
set -eu

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
gzip -t "$1"
tar -xzf "$1" -C "$dir"
app="$dir/NitroUI.app"
test -x "$app/NitroUI"
test -s "$app/main.hbc"
test -s "$app/_CodeSignature/CodeResources"
test "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = app.agenteasel.mobile
test "$(plutil -extract DTPlatformName raw "$app/Info.plist")" = iphonesimulator
test "$(lipo -archs "$app/NitroUI")" = arm64
codesign --verify --deep --strict "$app"
