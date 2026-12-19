#!/bin/bash
set -eu
set -o pipefail
mkdir -p .e2e/ci
# simctl bootstatus can finish before Xcode sees any simulator destinations.
# agent-device gives xcodebuild only 20s to find the UDID, even with --timeout 600000.
wait_for_destination() {
  for probe in {1..12}; do
    if (( probe > 1 )); then sleep 10; fi
    echo "Checking Xcode destination $E2E_IOS_DEVICE (probe $probe)" | tee -a .e2e/ci/ios-discovery.log
    if xcrun xcdevice list --timeout 5 | jq -e --arg udid "$E2E_IOS_DEVICE" \
      'any(.[]; .simulator and .available and .identifier == $udid)' >/dev/null; then
      return 0
    fi
  done
  echo "::error::Xcode did not find the booted simulator $E2E_IOS_DEVICE"
  return 1
}
prepare_runner() {
  node "$AGENT_DEVICE_CLI" prepare ios-runner --platform ios --udid "$E2E_IOS_DEVICE" \
    --session e2e-ios-0 --timeout 600000 --json
}
wait_for_destination
if ! prepare_runner | tee .e2e/ci/ios-prepare-1.json; then
  # A build failure can also surface as IOS_RUNNER_CONNECT_TIMEOUT.
  jq -e '
    def missing_destination:
      .runnerConnectFailureReason == "xcodebuild_exited_early" and
      .xcodebuild.exitCode == 70 and
      (.xcodebuild.stderr // "" | contains("Unable to find a device matching the provided destination specifier"));
    ((.error.details.dispatched // "no") == "no" and
      (.error.message // "" | contains("xcrun timed out after "))) or
    (.error.details |
      .dispatched == "no" and .reason == "IOS_RUNNER_CONNECT_TIMEOUT" and
      (.runnerConnectFailureReason == "runner_connect_refused" or missing_destination))
  ' .e2e/ci/ios-prepare-1.json >/dev/null || exit 1
  wait_for_destination
  prepare_runner | tee .e2e/ci/ios-prepare-2.json
fi
echo "iOS automation ready in ${SECONDS}s."
