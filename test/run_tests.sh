#!/bin/sh
# Runs the replay tests with Node if installed, otherwise macOS JavaScriptCore.
cd "$(dirname "$0")/.." || exit 1
if command -v node >/dev/null 2>&1; then
  exec node test/replay_test.js
fi
JSC=$(ls /System/Library/Frameworks/JavaScriptCore.framework/Versions/*/Helpers/jsc 2>/dev/null | head -1)
if [ -n "$JSC" ]; then
  exec "$JSC" test/replay_test.js
fi
echo "Need Node.js or macOS JavaScriptCore to run the tests." >&2
exit 1
