#!/usr/bin/env bash
# One-time setup of an Ubuntu 22.04/24.04 server (e.g. Oracle Cloud Always Free) for Max Computer.
# Run as root:  sudo bash setup-server.sh your-domain.example.com
# Safe to run again.
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "Usage: sudo bash setup-server.sh your-domain.example.com" >&2
  exit 1
fi

APP_DIR=/opt/maxcomputer
DATA_ROOT=/var/lib/maxcomputer
APP_USER=maxcomputer
export DEBIAN_FRONTEND=noninteractive

echo "==> Updating the system (this can take a few minutes)"
apt-get update -y
apt-get upgrade -y
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

echo "==> Adding 2 GB swap (helps small servers)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Installing Node.js 24"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "==> Installing Caddy (web server with automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Opening ports 80 and 443 in the server firewall"
for PORT in 80 443; do
  iptables -C INPUT -p tcp -m state --state NEW --dport "$PORT" -j ACCEPT 2>/dev/null \
    || iptables -I INPUT 1 -p tcp -m state --state NEW --dport "$PORT" -j ACCEPT
done
netfilter-persistent save

echo "==> Creating app user and folders"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA_ROOT" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$DATA_ROOT/data" "$DATA_ROOT/backups" "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_ROOT"
chmod 750 "$DATA_ROOT"
if [ ! -f /etc/maxcomputer.env ]; then
  printf '# Email settings etc. (same format as .env)\n' > /etc/maxcomputer.env
fi
chown root:"$APP_USER" /etc/maxcomputer.env
chmod 640 /etc/maxcomputer.env

echo "==> Creating the app service"
cat > /etc/systemd/system/maxcomputer.service <<EOF
[Unit]
Description=Max Computer shop manager
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=3000
Environment=DB_PATH=$DATA_ROOT/data/maxcomputer.db
EnvironmentFile=-/etc/maxcomputer.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=$DATA_ROOT

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable maxcomputer

echo "==> Configuring HTTPS for $DOMAIN"
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
EOF
systemctl reload caddy || systemctl restart caddy

echo "==> Scheduling daily backups (02:15, kept 30 days)"
cat > /etc/cron.d/maxcomputer-backup <<EOF
15 2 * * * $APP_USER DB_PATH=$DATA_ROOT/data/maxcomputer.db BACKUP_DIR=$DATA_ROOT/backups /usr/bin/node $APP_DIR/scripts/backup.mjs >> $DATA_ROOT/backup.log 2>&1
EOF
chmod 644 /etc/cron.d/maxcomputer-backup

echo
echo "Setup finished. Next: deploy the app (deploy.ps1 does this for you)."
