#!/bin/sh
# Stages the gateway payload that the desktop application carries.
#
# Runs inside the repository's development container (it needs the installed
# node_modules and the web build toolchain):
#
#   packaging/windows/stage.sh
#
# The payload is the gateway itself: the bundled server, the built UI, the Windows
# Node runtime and the Windows better-sqlite3 binary. The desktop shell
# (desktop/) is added on top of it by packaging/windows/build-installer.sh.
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
STAGE=${STAGE:-$ROOT/desktop/payload}
NODE_VERSION=22.24.0
NODE_ABI=127
BSQ_VERSION=11.10.0
BUILD_DIR=$(mktemp -d)
trap 'rm -rf "$BUILD_DIR"' EXIT

echo "==> Building the web UI"
npm run build -w web

echo "==> Bundling the server"
npx esbuild server/src/index.ts \
  --bundle --platform=node --target=node22 --format=esm \
  --external:better-sqlite3 \
  --banner:js="import { createRequire as __createRequire } from \"node:module\"; const require = __createRequire(import.meta.url);" \
  --outfile="$BUILD_DIR/server/index.mjs" --log-level=warning

npx esbuild server/src/scripts/desktopRecovery.ts \
  --bundle --platform=node --target=node22 --format=esm \
  --external:better-sqlite3 \
  --banner:js="import { createRequire as __createRequire } from \"node:module\"; const require = __createRequire(import.meta.url);" \
  --outfile="$BUILD_DIR/server/recover.mjs" --log-level=warning

echo "==> Staging the Windows payload in $STAGE"
rm -rf "$STAGE"
mkdir -p "$STAGE/app/server" "$STAGE/app/node_modules"

curl -fsSL --retry 2 -o "$STAGE/node.exe" "https://nodejs.org/dist/v${NODE_VERSION}/win-x64/node.exe"
curl -fsSL --retry 2 -o "$BUILD_DIR/bsq.tar.gz" \
  "https://github.com/WiseLibs/better-sqlite3/releases/download/v${BSQ_VERSION}/better-sqlite3-v${BSQ_VERSION}-node-v${NODE_ABI}-win32-x64.tar.gz"

cp "$BUILD_DIR/server/recover.mjs" "$STAGE/app/server/recover.mjs"
cp "$BUILD_DIR/server/index.mjs" "$STAGE/app/server/index.mjs"
# The bundled server reads its version from this manifest, exactly as it reads the
# repository root's in development, so the number is never repeated in code.
node -p "JSON.stringify({ name: 'neverdark-gateway', version: require('./package.json').version })" > "$STAGE/app/package.json"
mkdir -p "$STAGE/app/web"
cp -r web/dist "$STAGE/app/web/dist"

# Only the runtime packages are shipped: the server bundle inlines everything
# else. better-sqlite3 keeps its compiled Windows binary and drops its sources.
for package in better-sqlite3 bindings file-uri-to-path; do
  cp -r "node_modules/$package" "$STAGE/app/node_modules/$package"
done
rm -rf "$STAGE/app/node_modules/better-sqlite3/src" "$STAGE/app/node_modules/better-sqlite3/deps"
mkdir -p "$STAGE/app/node_modules/better-sqlite3/build/Release"
tar xzf "$BUILD_DIR/bsq.tar.gz" -C "$STAGE/app/node_modules/better-sqlite3"

# The installed README carries the version it was built from, read from the one
# authoritative manifest, so it can never go stale against the artifact.
VERSION=$(node -p "require('./package.json').version")
sed "s/__VERSION__/$VERSION/" "$ROOT/packaging/windows/README.txt" > "$STAGE/README.txt"

# The update trust anchor: the PUBLIC half of the Ed25519 signing key. The desktop
# application passes its path to the gateway, which verifies signed update
# manifests with it. Without this file the application says it cannot verify
# updates instead of trusting an unsigned one. A private key never goes here.
KEY_FILE=${NDG_UPDATE_PUBLIC_KEY_FILE:-$ROOT/packaging/update-public-key.txt}
if [ -f "$KEY_FILE" ]; then
  cp "$KEY_FILE" "$STAGE/update-public-key.txt"
  echo "==> Update signing key staged from $KEY_FILE"
else
  echo "==> No update signing key at $KEY_FILE: this build will report that it cannot verify updates."
fi

# Only the public verification key may travel with the application. A private
# signing key in the payload would let anyone sign an update for every install,
# so the build stops rather than shipping it.
if [ -n "${NDG_DISTRIBUTION_URL:-}" ]; then
  node -e "process.stdout.write(require('./desktop/src/distribution.js').distribution(process.env.NDG_DISTRIBUTION_URL))" > "$STAGE/update-feed.txt"
fi
PRIVATE_KEY_PATTERN='-----BEGIN [A-Z ]*PRIVATE KEY-----'
if grep -rlaE "$PRIVATE_KEY_PATTERN" "$STAGE" >/dev/null 2>&1; then
  echo "A private key was found in the staged payload — refusing to package it:" >&2
  grep -rlaE "$PRIVATE_KEY_PATTERN" "$STAGE" >&2
  exit 1
fi

echo "==> Staged: $(du -sh "$STAGE" | cut -f1) in $STAGE"
