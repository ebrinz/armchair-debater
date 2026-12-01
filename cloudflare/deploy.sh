#!/usr/bin/env bash
# Build the arcade for Cloudflare and deploy the Worker with its container image.
#
#   ./deploy.sh              deploy
#   ./deploy.sh --dry-run    build everything, upload nothing
#
# The live game is deployed by Cloudflare itself (Workers Builds) on a push to
# the `release` branch, running this same script. Run it by hand only to deploy
# from this machine instead.
#
# Needs `wrangler login` (or CLOUDFLARE_API_TOKEN with deploy rights) and a
# Docker-compatible engine to build the image. Docker is used if it is there;
# otherwise Podman, whose machine must be running (`podman machine start`).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Cloudflare's own builds (WORKERS_CI) bring their image builder with them.
if ! command -v docker >/dev/null 2>&1 && [[ -z "${WORKERS_CI:-}" ]]; then
  command -v podman >/dev/null 2>&1 || { echo "Neither docker nor podman is installed." >&2; exit 1; }
  export WRANGLER_DOCKER_BIN="$HERE/podman-as-docker.sh"
  export DOCKER_HOST="unix://$(podman machine inspect --format '{{.ConnectionInfo.PodmanSocket.Path}}')"
fi

echo "Building the arcade…"
( cd "$HERE/../client" && { [[ -d node_modules ]] || npm ci --silent; } \
    && VITE_SAME_ORIGIN=1 VITE_TRANSPORT=websocket npx vite build --logLevel warn )
# So ./armchair rebuilds its own WebRTC build next time, not serve this one.
rm -f "$HERE/../client/dist/.armchair-build"

cd "$HERE"
[[ -d node_modules ]] || npm ci --silent
exec npx wrangler deploy "$@"
