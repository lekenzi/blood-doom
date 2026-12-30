#!/bin/sh
# Runs every part of the end-to-end test at once. Usage: tools/test.sh path/to/freedoom1.wad
cd "$(dirname "$0")"
pids=""
for part in rules 1 2 3 4; do node test.mjs "$1" "$part" & pids="$pids $!"; done
bad=0
for p in $pids; do wait "$p" || bad=1; done
exit $bad
