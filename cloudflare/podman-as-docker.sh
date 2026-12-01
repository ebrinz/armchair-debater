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
# Podman pushes compressed layers, so the image's digest in the registry is not
# the one Podman reports locally, and Wrangler asks for the local one. Remember
# the digest each push really got, and answer Wrangler's question with it.
pushed() { echo "${TMPDIR:-/tmp}/armchair-pushed-$(echo -n "$1" | shasum | cut -c1-16)"; }
if [[ "${args[0]:-}" == "push" && ${#args[@]} -eq 2 ]]; then
  exec podman push --digestfile "$(pushed "${args[1]}")" "${args[1]}"
fi
if [[ "${args[*]:0:2}" == "image inspect" && "${args[*]}" == *RepoDigests* && -s "$(pushed "${args[2]}")" ]]; then
  echo "[\"${args[2]%:*}@$(cat "$(pushed "${args[2]}")")\"]"
  exit 0
fi
exec podman "${args[@]}"
