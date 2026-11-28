#!/usr/bin/env bash
# Wrangler builds and pushes the container image by calling `docker`. This lets
# it call Podman instead: the same commands, minus the one flag Podman's build
# does not know (--provenance, a BuildKit option).
set -euo pipefail
args=()
for arg in "$@"; do
  [[ "$arg" == --provenance* ]] || args+=("$arg")
done
if [[ "${args[0]:-}" == "build" ]]; then
  # SELinux labelling off: this Mac's Podman machine cannot read the build
  # context with it on.
  args=("build" "--security-opt" "label=disable" "${args[@]:1}")
fi
exec podman "${args[@]}"
