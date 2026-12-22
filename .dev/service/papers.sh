#!/usr/bin/env bash
# The papers service on this machine, by its earlier name: build is `.dev/service/build.sh go`, and
# the rest is `cortex service`, for the hub and the papers service together.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
case "${1:-}" in
build) exec "$here/build.sh" go ;;
render) set -- show ;;
esac
exec "$here/../bin/cortex" service "$@"
