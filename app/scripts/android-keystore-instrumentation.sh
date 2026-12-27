#!/usr/bin/env bash
set -uo pipefail

DIAGNOSTICS_DIR="build/android-instrumentation-diagnostics"
RESULTS_DIR="app/build/outputs/androidTest-results/connected/debug"
REPORTS_DIR="app/build/reports/androidTests/connected/debug"
RESTART_TEST="com.nexira.prototype.security.SecureStorageProcessRestartTest"
STORAGE_TEST="com.nexira.prototype.security.SecureStoragePluginInstrumentedTest"
EXAMPLE_TEST="com.getcapacitor.myapp.ExampleInstrumentedTest"
TEST_EXIT=0

mkdir -p "$DIAGNOSTICS_DIR"

run_test() {
  local test_class="$1"
  local test_method="$2"
  local log_file="$3"
  local expected_marker="$4"
  local result_dir="$DIAGNOSTICS_DIR/results/$(basename "$log_file" .log)"
  local xml_file
  local found_result=0

  # Each invocation must be validated against its own fresh Android test report.
  rm -rf "$RESULTS_DIR" "$REPORTS_DIR"
  mkdir -p "$result_dir"

  echo "Running ${test_class}${test_method:+#$test_method}"
  if [[ -n "$test_method" ]]; then
    ./gradlew connectedDebugAndroidTest "-Pandroid.testInstrumentationRunnerArguments.class=${test_class}#${test_method}" --stacktrace > "$log_file" 2>&1
  else
    ./gradlew connectedDebugAndroidTest "-Pandroid.testInstrumentationRunnerArguments.class=${test_class}" --stacktrace > "$log_file" 2>&1
  fi
  local command_status=$?
  cat "$log_file"

  if [[ -d "$RESULTS_DIR" ]]; then
    cp -a "$RESULTS_DIR/." "$result_dir/"
  fi
  if [[ -d "$REPORTS_DIR" ]]; then
    mkdir -p "$result_dir/reports"
    cp -a "$REPORTS_DIR/." "$result_dir/reports/"
  fi

  if [[ "$command_status" -ne 0 ]]; then
    echo "::error title=Android instrumentation failed::${test_class}${test_method:+#$test_method} exited with status ${command_status}."
    return 1
  fi

  # Gradle's console output does not print individual AndroidJUnitRunner method
  # names. Validate the authoritative connected-test XML instead.
  while IFS= read -r -d '' xml_file; do
    if python3 - "$expected_marker" "$xml_file" <<'PY'
import sys
import xml.etree.ElementTree as ET

expected = sys.argv[1]
path = sys.argv[2]
try:
    root = ET.parse(path).getroot()
except (ET.ParseError, OSError):
    raise SystemExit(1)

for case in root.iter("testcase"):
    if case.attrib.get("name") != expected:
        continue
    if any(child.tag in {"failure", "error", "skipped"} for child in case):
        raise SystemExit(1)
    if int(root.attrib.get("failures", "0")) or int(root.attrib.get("errors", "0")):
        raise SystemExit(1)
    print(f"PASS: {expected} verified in {path}")
    raise SystemExit(0)
raise SystemExit(1)
PY
    then
      found_result=1
      break
    fi
  done < <(find "$RESULTS_DIR" -type f -name 'TEST-*.xml' -print0 2>/dev/null)

  if [[ "$found_result" -ne 1 ]]; then
    echo "::error title=Android instrumentation result missing or failed::Expected passing test case '${expected_marker}' was not found in a fresh connected-test XML report. See ${result_dir}."
    return 1
  fi

  return 0
}

if ! run_test "$EXAMPLE_TEST" "useAppContext" "$DIAGNOSTICS_DIR/example-instrumented-test.log" "useAppContext"; then
  TEST_EXIT=1
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_test "$STORAGE_TEST" "" "$DIAGNOSTICS_DIR/secure-storage-instrumented-tests.log" "rejectsCiphertextAfterKeystoreKeyReplacement"; then
    TEST_EXIT=1
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_test "$RESTART_TEST" "persistSessionForProcessRestart" "$DIAGNOSTICS_DIR/process-restart-persist.log" "persistSessionForProcessRestart"; then
    TEST_EXIT=1
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  adb shell am force-stop com.nexira.prototype
  if [[ -n "$(adb shell pidof com.nexira.prototype 2>/dev/null || true)" ]]; then
    echo "::error title=Android process restart test failed::The NEXIRA app process remained alive after force-stop."
    TEST_EXIT=1
  fi
fi

if [[ "$TEST_EXIT" -eq 0 ]]; then
  if ! run_test "$RESTART_TEST" "restoreSessionAfterProcessRestart" "$DIAGNOSTICS_DIR/process-restart-restore.log" "restoreSessionAfterProcessRestart"; then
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
