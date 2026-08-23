#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$HOME/livi-source/LIVI"
APPIMAGE_INSTALL_PATH="$HOME/LIVI/LIVI.AppImage"
APPIMAGE_LOG="$HOME/LIVI/LIVI.log"

cd "$REPO_DIR"

echo "→ [1/5] Installing dependencies (frozen lockfile)"
pnpm run install:ci

echo ""
echo "Build the CarPlay compositor (livi-compositor) too?"
echo "  y = full build via 'build:linux:arm64' (native + app + compositor + AppImage)"
echo "  n = skip compositor step, reuse whatever's already in out/compositor"
echo "      (fails if out/compositor doesn't exist yet from a prior full build)"
read -r -p "Build compositor? [y/N]: " BUILD_COMPOSITOR
BUILD_COMPOSITOR="${BUILD_COMPOSITOR:-n}"

echo "→ [2/5] Building arm64"
if [[ "$BUILD_COMPOSITOR" =~ ^[Yy]$ ]]; then
  echo "   Full chain, including compositor rebuild"
  pnpm run build:linux:arm64
else
  if [[ ! -d "$REPO_DIR/out/compositor" ]]; then
    echo "   out/compositor not found — compositor must be built at least once." >&2
    echo "   Re-run and choose 'y', or run 'pnpm run build:compositor:linux' manually first." >&2
    exit 1
  fi
  echo "   Skipping compositor rebuild, reusing existing out/compositor"
  pnpm run build:native:arm64
  pnpm run build:app
  pnpm exec electron-builder --linux AppImage --arm64 --publish never --config
fi

echo "→ [3/5] Stopping any running instance"
pkill -f LIVI.AppImage 2>/dev/null || true
sleep 1

echo "→ [4/5] Copying AppImage to install location"
mkdir -p "$(dirname "$APPIMAGE_INSTALL_PATH")"
cp dist/*.AppImage "$APPIMAGE_INSTALL_PATH"

echo "→ [5/5] Setting executable flag and launching"
chmod +x "$APPIMAGE_INSTALL_PATH"
sleep 1
"$APPIMAGE_INSTALL_PATH" --no-sandbox > "$APPIMAGE_LOG" 2>&1 &

echo "→ Done. LIVI running (PID $!), logging to $APPIMAGE_LOG"
