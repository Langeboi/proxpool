#!/bin/sh
# One-command install: generates .env with random secrets (first run only) and starts ProxMAXX.
set -e
cd "$(dirname "$0")"
if [ ! -f .env ]; then
  pw=$(openssl rand -hex 12)
  cat > .env <<ENV
POSTGRES_PASSWORD=$(openssl rand -hex 24)
ADMIN_USER=admin
ADMIN_PASSWORD=$pw
APP_SECRET=$(openssl rand -hex 32)
HTTP_PORT=8080
SYNC_INTERVAL_SECONDS=15
VMID_START=10000
ENV
  chmod 600 .env
  echo "Created .env. Sign in as admin with password: $pw"
fi
docker compose up -d --build
echo "ProxMAXX is starting on http://$(hostname -I 2>/dev/null | awk '{print $1}'):$(grep HTTP_PORT .env | cut -d= -f2)"
