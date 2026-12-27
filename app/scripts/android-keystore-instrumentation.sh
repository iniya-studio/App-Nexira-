#!/usr/bin/env bash
set -uo pipefail

DIAGNOSTICS_DIR="build/android-instrumentation-diagnostics"
RESTART_TEST="com.nexira.prototype.security.SecureStorageProcessRestartTest"
STORAGE_TEST="com.nexira.prototype.security.SecureStoragePluginInstrumentedTest"
EXAMPLE_TEST="com.getcapacitor.myapp.ExampleInstrumentedTest"
TEST_RUNNER="com.nexira.prototype.test/androidx.test.runner.AndroidJUnitRunner"
TEST_EXIT=0

mkdir -p "$DIAGNOSTICS_DIR"

run_instrumentation() {
  local selector="$1"
  local log_file="$2"
  local summary

  echo "Running AndroidJUnitRunner selector: $selector"
  if adb shell am instrument -w -r -e class "$selector" "$TEST_RUNNER" > "$log_file" 2>&1; then
    :
  else
    local command_status=$?
    cat "$log_file"
    echo "::error title=Android instrumentation command failed::Selector '$selector' exited with status $command_status."
    return 1
  fi

  cat "$log_file"
  summary="$(grep -E 'OK \([0-9]+ tests?\)' "$log_file" | tail -n 1 || true)"
  if [[ -z "$summary" ]] || grep -Eq '(^|[[:space:]])(FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed)' "$log_file"; then
    echo "::error title=Android instrumentation test failed::Selector '$selector' did not produce a passing AndroidJUnitRunner summary."
    return 1
  fi

  echo "PASS: $selector — $summary"
  return 0
}

echo "Building instrumentation APKs once; no connected-test task is used because Gradle's test installer uninstalls the target app after each invocation."
if ./gradlew assembleDebug assembleDebugAndroidTest --stacktrace > "$DIAGNOSTICS_DIR/build-instrumentation-apks.log" 2>&1; then
  cat "$DIAGNOSTICS_DIR/build-instrumentation-apks.log"
else
  cat "$DIAGNOSTICS_DIR/build-instrumentation-apks.log"
  echo "::error title=Android instrumentation APK build failed::Could not assemble the target and test APKs."
  TEST_EXIT=1
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! adb install -r app/build/outputs/apk/debug/app-debug.apk > "$DIAGNOSTICS_DIR/install-target-apk.log" 2>&1; then
    cat "$DIAGNOSTICS_DIR/install-target-apk.log"
    echo "::error title=Android instrumentation install failed::Could not install the NEXIRA target APK."
    TEST_EXIT=1
  else
    cat "$DIAGNOSTICS_DIR/install-target-apk.log"
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk > "$DIAGNOSTICS_DIR/install-test-apk.log" 2>&1; then
    cat "$DIAGNOSTICS_DIR/install-test-apk.log"
    echo "::error title=Android instrumentation install failed::Could not install the Android test APK."
    TEST_EXIT=1
  else
    cat "$DIAGNOSTICS_DIR/install-test-apk.log"
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  adb shell pm clear com.nexira.prototype > "$DIAGNOSTICS_DIR/clear-target-data.log" 2>&1 || TEST_EXIT=1
  cat "$DIAGNOSTICS_DIR/clear-target-data.log"
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_instrumentation "$EXAMPLE_TEST#useAppContext" "$DIAGNOSTICS_DIR/example-instrumented-test.log"; then
    TEST_EXIT=1
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_instrumentation "$STORAGE_TEST" "$DIAGNOSTICS_DIR/secure-storage-instrumented-tests.log"; then
    TEST_EXIT=1
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_instrumentation "$RESTART_TEST#persistSessionForProcessRestart" "$DIAGNOSTICS_DIR/process-restart-persist.log"; then
    TEST_EXIT=1
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  adb shell am force-stop com.nexira.prototype
  sleep 2
  if [[ -n "$(adb shell pidof com.nexira.prototype 2>/dev/null || true)" ]]; then
    echo "::error title=Android process restart test failed::The NEXIRA app process remained alive after force-stop."
    TEST_EXIT=1
  else
    echo "PASS: NEXIRA target process is stopped; app data and installation are intentionally preserved."
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_instrumentation "$RESTART_TEST#restoreSessionAfterProcessRestart" "$DIAGNOSTICS_DIR/process-restart-restore.log"; then
    TEST_EXIT=1
  fi
fi

adb devices -l > "$DIAGNOSTICS_DIR/adb-devices.txt" 2>&1 || true
adb logcat -d -b all -v threadtime > "$DIAGNOSTICS_DIR/logcat-all.txt" 2>&1 || true
adb shell dumpsys activity processes > "$DIAGNOSTICS_DIR/activity-processes.txt" 2>&1 || true
adb shell dumpsys activity lastanr > "$DIAGNOSTICS_DIR/last-anr.txt" 2>&1 || true
adb shell dumpsys dropbox --print data_app_anr > "$DIAGNOSTICS_DIR/dropbox-data-app-anr.txt" 2>&1 || true
adb shell dumpsys package com.nexira.prototype > "$DIAGNOSTICS_DIR/package-info.txt" 2>&1 || true

exit "$TEST_EXIT"
