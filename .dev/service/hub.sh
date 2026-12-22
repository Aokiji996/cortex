#!/usr/bin/env bash
# The hub on this machine, by its earlier name: build is .dev/service/build.sh, and install, check,
# remove and render (now show) are `cortex service`, for the hub and the papers service together.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
case "${1:-}" in
build) "$here/build.sh" go && exec "$here/build.sh" page ;;
render) set -- show ;;
esac
exec "$here/../bin/cortex" service "$@"
