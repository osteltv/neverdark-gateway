#!/bin/sh
# Builds the Neverdark Gateway Windows desktop application installer.
#
# Prerequisite: packaging/windows/stage.sh has produced the gateway payload.
# Needs Node and npm; makensis comes from the host if it is installed, otherwise
# from a Debian container. No Windows machine and no Wine are required — the NSIS
# target of electron-builder is not used, because generating its uninstaller on
# Linux needs Wine.
#
#   packaging/windows/build-installer.sh [output-directory]
#
# Output: <output-directory>/Neverdark-Gateway-Setup-<version>.exe and SHA256SUMS.txt
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
STAGE=${STAGE:-$ROOT/desktop/payload}
OUT=${1:-$ROOT/releases/windows}
# One source for the version: the root package manifest. The desktop package is
# its own npm project and must carry the same number, so the mismatch is caught
# here rather than in a shipped installer.
VERSION=$(node -p "require('$ROOT/package.json').version")
DESKTOP_VERSION=$(node -p "require('$ROOT/desktop/package.json').version")
if [ "$VERSION" != "$DESKTOP_VERSION" ]; then
  echo "Version mismatch: root package.json says $VERSION, desktop/package.json says $DESKTOP_VERSION." >&2
  exit 1
fi
INSTALLER="Neverdark-Gateway-Setup-${VERSION}.exe"
APP_STAGE=$OUT/win-unpacked
ICON=$ROOT/desktop/build-resources/icon.ico

if [ ! -f "$STAGE/node.exe" ] || [ ! -f "$STAGE/app/server/index.mjs" ]; then
  echo "No staged payload in $STAGE — run packaging/windows/stage.sh first." >&2
  exit 1
fi

if [ ! -f "$ICON" ]; then
  echo "The application icon is missing. Regenerate it with:" >&2
  echo "  go run packaging/windows/icon/main.go desktop/build-resources/icon.ico" >&2
  exit 1
fi

if [ ! -d "$ROOT/desktop/node_modules" ]; then
  echo "==> Installing the desktop build toolchain"
  (cd "$ROOT/desktop" && npm ci --no-audit --no-fund)
fi

echo "==> Assembling the Windows application"
mkdir -p "$OUT"
rm -rf "$APP_STAGE"
rm -f "$OUT"/Neverdark-Gateway-Setup-*.exe "$OUT"/*.7z "$OUT"/builder-debug.yml
(cd "$ROOT/desktop" && npx electron-builder --win dir --x64 --publish never)

if [ ! -f "$APP_STAGE/Neverdark Gateway.exe" ]; then
  echo "electron-builder did not produce $APP_STAGE/Neverdark Gateway.exe" >&2
  exit 1
fi

echo "==> Building the installer"
rm -f "$OUT/$INSTALLER"
if command -v makensis >/dev/null 2>&1; then
  makensis -DICON="$ICON" -DOUTFILE="$OUT/$INSTALLER" -DSTAGE="$APP_STAGE" -DAPP_VERSION="$VERSION" "$ROOT/packaging/windows/installer.nsi"
else
  docker run --rm -v "$ROOT:/src:ro" -v "$OUT:/out" -v "$ICON:/icon.ico:ro" -w /src debian:bookworm-slim sh -c "
    set -e
    apt-get update -qq >/dev/null
    apt-get install -y -qq nsis >/dev/null
    makensis -DICON=/icon.ico -DOUTFILE=/out/$INSTALLER -DSTAGE=/out/win-unpacked -DAPP_VERSION=$VERSION /src/packaging/windows/installer.nsi
  "
fi

cd "$OUT"
sha256sum "$INSTALLER" > SHA256SUMS.txt
cat SHA256SUMS.txt
ls -l "$INSTALLER"
