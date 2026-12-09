#!/usr/bin/env bash
# Runs the fork suites against the public Aevum testnet RPC.
#
# Retries (up to 3 attempts in all) only when the failure comes from the RPC or the network:
# forge could not reach the RPC, or every failing test failed on an RPC error. Any other failure,
# including a single test that failed on an assertion, fails straight away with no retry.
#
# Usage: .github/scripts/fork-tests.sh [rpc-url] [log-file]
# The last attempt's forge output is kept in log-file when one is given.
set -uo pipefail

RPC_URL="${1:-https://rpc-test.qday.info}"
MAX_ATTEMPTS=3

# Error text forge prints when the RPC or the network fails, captured from real runs against an
# unreachable host, a refused connection and an RPC answering 429/503. forge retries 429/503
# itself before printing "Max retries exceeded".
NETWORK_RE='error sending request|could not instantiate forked environment|Max retries exceeded|HTTP error [0-9]{3}|Connection refused|connection (reset|closed)|dns error|failed to lookup address|timed out|backend: failed'

cd "$(dirname "$0")/../../contracts"
if [ -n "${2:-}" ]; then
  log="$2"
else
  log="$(mktemp)"
  trap 'rm -f "$log"' EXIT
fi

for attempt in $(seq 1 "$MAX_ATTEMPTS"); do
  echo "::group::Fork tests, attempt $attempt of $MAX_ATTEMPTS"
  forge test --match-path 'test/fork/*' --fork-url "$RPC_URL" -vv 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  echo "::endgroup::"

  if [ "$status" -eq 0 ]; then
    echo "Fork tests passed on attempt $attempt."
    exit 0
  fi

  failing="$(grep -F '[FAIL' "$log" || true)"
  if [ -n "$failing" ]; then
    # Some tests ran and failed. Retry only if every failure is an RPC error.
    if grep -vqE "$NETWORK_RE" <<<"$failing"; then
      echo "::error::Fork tests failed (not an RPC or network error). Not retrying."
      exit "$status"
    fi
  elif ! grep -qE "$NETWORK_RE" "$log"; then
    # No test ran and the error is not a network one (a compile error, for example).
    echo "::error::forge failed before running tests, and not on an RPC or network error. Not retrying."
    exit "$status"
  fi

  if [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
    wait_s=$((attempt * 30))
    echo "::warning::RPC or network error on attempt $attempt. Retrying in ${wait_s}s."
    sleep "$wait_s"
  fi
done

echo "::error::Fork tests failed on an RPC or network error in all $MAX_ATTEMPTS attempts."
exit 1
