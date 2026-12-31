#!/bin/sh
# Builds the Neverdark Gateway Windows installer from a staged payload.
#
# Prerequisite: packaging/windows/stage.sh has produced the stage directory.
# Needs Docker only (the Go toolchain and makensis run in containers), so the
# installer can be produced from Linux or macOS. Accept-testing the result still
# needs a Windows machine.
#
#   packaging/windows/build-installer.sh [output-directory]
#
# Output: <output-directory>/Neverdark-Gateway-Setup-0.1.0.exe and SHA256SUMS.txt
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
STAGE=${STAGE:-/tmp/ndg-win-stage}
OUT=${1:-$ROOT/releases/windows}

if [ ! -f "$STAGE/node.exe" ] || [ ! -f "$STAGE/app/server/index.mjs" ]; then
  echo "No staged payload in $STAGE — run packaging/windows/stage.sh first." >&2
  exit 1
fi

echo "==> Building the icon and the launcher"
docker run --rm -v "$ROOT:/src" -v "$STAGE:/stage" -w /src golang:1.20 sh -c '
  set -e
  go run packaging/windows/icon/main.go /stage/icon.ico
  cd packaging/windows/launcher
  GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o /stage/neverdark-gateway.exe .
'

echo "==> Building the installer"
mkdir -p "$OUT"
docker run --rm -v "$ROOT:/src:ro" -v "$STAGE:/stage:ro" -v "$OUT:/out" -w /src debian:bookworm-slim sh -c '
  set -e
  apt-get update -qq >/dev/null
  apt-get install -y -qq nsis >/dev/null
  makensis -DICON=/stage/icon.ico -DOUTFILE=/out/Neverdark-Gateway-Setup-0.1.0.exe -DSTAGE=/stage /src/packaging/windows/installer.nsi
'

cd "$OUT"
sha256sum Neverdark-Gateway-Setup-0.1.0.exe > SHA256SUMS.txt
cat SHA256SUMS.txt
ls -l Neverdark-Gateway-Setup-0.1.0.exe
