#!/usr/bin/env bash
# Installs a new release of the app. Run as root:  sudo bash update.sh /tmp/maxcomputer-release.tgz
# Your data (/var/lib/maxcomputer) is never touched.
set -euo pipefail

TARBALL="${1:-/tmp/maxcomputer-release.tgz}"
APP_DIR=/opt/maxcomputer

echo "==> Unpacking release"
NEW=$(mktemp -d /opt/maxcomputer-new.XXXXXX)
tar -xzf "$TARBALL" -C "$NEW"

echo "==> Installing server libraries"
cd "$NEW"
npm ci --omit=dev --no-audit --no-fund

echo "==> Switching to the new version"
rm -rf "${APP_DIR}.previous"
if [ -d "$APP_DIR" ]; then mv "$APP_DIR" "${APP_DIR}.previous"; fi
mv "$NEW" "$APP_DIR"
chmod -R a+rX "$APP_DIR"

systemctl restart maxcomputer
sleep 3
if systemctl is-active --quiet maxcomputer; then
  echo "==> App is running."
  rm -f "$TARBALL"
else
  echo "!! The app failed to start. Last log lines:" >&2
  journalctl -u maxcomputer -n 40 --no-pager >&2
  if [ -d "${APP_DIR}.previous" ]; then
    echo "!! Rolling back to the previous version." >&2
    rm -rf "$APP_DIR" && mv "${APP_DIR}.previous" "$APP_DIR"
    systemctl restart maxcomputer
  fi
  exit 1
fi
