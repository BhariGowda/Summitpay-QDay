#!/usr/bin/env bash
# Writes a per-suite table of forge test results to the GitHub step summary, parsed from the
# output of `forge test` (each "Ran N tests for <file>:<Suite>" line and the "Suite result" line
# after it). Nothing is hardcoded: the counts are whatever forge printed in this run.
#
# Usage: .github/scripts/test-summary.sh <title> <forge-log>
# Writes to $GITHUB_STEP_SUMMARY, or to stdout when that is unset (for local runs).
set -euo pipefail

title="$1"
log="$2"
out="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

{
  echo "### $title"
  echo
  if [ ! -s "$log" ]; then
    echo "No forge output was captured, so there are no counts. See the step log."
    echo
    exit 0
  fi

  rows="$(sed 's/\x1b\[[0-9;]*m//g' "$log" | awk '
    /^Ran [0-9]+ tests? for / { suite = $NF; next }
    /^Suite result: / && suite != "" {
      status = ($3 == "ok.") ? "ok" : "FAILED"
      passed = $4; failed = $6; skipped = $8
      gsub(/;/, "", failed); gsub(/;/, "", skipped)
      printf "| `%s` | %s | %s | %s | %s |\n", suite, status, passed, failed, skipped
      suite = ""
    }
  ')"

  if [ -z "$rows" ]; then
    echo "forge did not report any suite results (it may have failed before running tests). See the step log."
    echo
    exit 0
  fi

  echo "| Suite | Result | Passed | Failed | Skipped |"
  echo "|---|---|---|---|---|"
  echo "$rows"
  echo
  total="$(sed 's/\x1b\[[0-9;]*m//g' "$log" | grep -E '^Ran [0-9]+ test suites' | tail -n 1 || true)"
  if [ -n "$total" ]; then
    echo "forge: ${total#*: }"
    echo
  fi
} >> "$out"
