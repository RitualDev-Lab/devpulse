#!/usr/bin/env bash
set -euo pipefail

# One-line Docker Compose Self-Host Bootstrap for DevPulse
INSTALL_DIR="${DEVPULSE_DIR:-$HOME/devpulse-selfhost}"
REPO_URL="${DEVPULSE_REPO:-https://github.com/RitualDev-Lab/devpulse.git}"

echo "Installing DevPulse self-hosted stack into ${INSTALL_DIR}..."

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker Engine is required (https://docs.docker.com/get-docker/)." >&2
  exit 1
fi

if [ ! -d "${INSTALL_DIR}/.git" ]; then
  git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
fi

cd "${INSTALL_DIR}"

if [ ! -f ".env" ]; then
  SECRET=$(openssl rand -hex 32 2>/dev/null || node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  ENCRYPTION_KEY=$(openssl rand -hex 32 2>/dev/null || node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  cat <<EOF > .env
AUTH_SECRET=${SECRET}
NEXTAUTH_SECRET=${SECRET}
ENCRYPTION_SECRET=${ENCRYPTION_KEY}
TURSO_DATABASE_URL=http://libsql:8080
TURSO_AUTH_TOKEN=selfhost-local-token
NEXT_PUBLIC_APP_URL=http://localhost:3000
EOF
  chmod 0600 .env
fi

docker compose up -d --build
echo "DevPulse is starting at http://localhost:3000"
