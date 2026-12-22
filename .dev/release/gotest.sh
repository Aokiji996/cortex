#!/usr/bin/env bash
# gotest.sh <part> <parts>: one part of the tests of the Go module in this folder; with one part,
# all of them. Part 1 is every package but the hub's core, whose tests are dealt to the other parts.
set -euo pipefail
part=${1:?which part} parts=${2:?of how many}
if [ "$parts" = 1 ]; then exec go test ./...; fi
if [ "$part" = 1 ]; then
	go list ./... | grep -v '/internal/core$' | xargs go test
	exit
fi
names=$(go test -list '^Test' ./internal/core | tr -d '\r' | awk -v p=$((part - 2)) -v n=$((parts - 1)) '/^Test/ && i++ % n == p' | paste -sd '|' -)
[ -n "$names" ]
exec go test -run "^($names)\$" -timeout 15m ./internal/core
