#!/usr/bin/env bash
# Runs ON THE SERVER, in the copied code (push.sh calls it): builds the app and starts or renews its container.
#   first run:   deploy/shared-server/up.sh --domain soggiorno.example.org
#   afterwards:  deploy/shared-server/up.sh
# Settings and data are kept in $SOGGIORNO_HOME (default: ~/soggiorno-data), outside the code.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export SOGGIORNO_HOME="${SOGGIORNO_HOME:-$HOME/soggiorno-data}"
domain=""
while [ $# -gt 0 ]; do case "$1" in --domain) domain="${2:-}"; shift 2 ;; *) echo "unknown argument: $1" >&2; exit 2 ;; esac; done

mkdir -p "$SOGGIORNO_HOME/data" "$SOGGIORNO_HOME/uploads" "$SOGGIORNO_HOME/edge"
env_file="$SOGGIORNO_HOME/app.env"
if [ ! -f "$env_file" ]; then
  [ -n "$domain" ] || { echo "first run: name the address, e.g. up.sh --domain soggiorno.example.org" >&2; exit 2; }
  case "$domain" in *[!A-Za-z0-9.-]*|.*|*.|-*) echo "not a host name: $domain" >&2; exit 2 ;; esac
  umask 077
  # the secret is made here and never shown; it signs the login cookies and encrypts stored portal passwords
  secret="$(openssl rand -hex 32)"
  [ "${#secret}" -eq 64 ] || { echo "could not make a secret (openssl)" >&2; exit 2; }
  sed -e "s|^DOMAIN=.*|DOMAIN=$domain|" -e "s|^APP_SECRET=.*|APP_SECRET=$secret|" \
      -e "s|^APP_UID=.*|APP_UID=$(id -u)|" -e "s|^APP_GID=.*|APP_GID=$(id -g)|" "$here/app.env.example" > "$env_file"
  echo "created $env_file for https://$domain"
elif [ -n "$domain" ] && ! grep -qx "DOMAIN=$domain" "$env_file"; then
  echo "$env_file already names another address; change DOMAIN there if you mean to move the app" >&2; exit 2
fi
chmod 600 "$env_file"
# without a secret of its own the app would sign login cookies with a value everybody can read (it refuses to start)
grep -Eq '^APP_SECRET=.{32,}$' "$env_file" || { echo "$env_file has no APP_SECRET: add one (openssl rand -hex 32)" >&2; exit 2; }

cd "$here"
docker compose --env-file "$env_file" build --pull   # --pull: with the security updates of the Node image
docker compose --env-file "$env_file" up -d
# wait until the app answers inside its container (the healthcheck asks the same)
for i in $(seq 1 30); do
  state="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose --env-file "$env_file" ps -q soggiorno)" 2>/dev/null || true)"
  [ "$state" = healthy ] && { echo "the app is up (healthy)"; exit 0; }
  sleep 2
done
echo "the app did not become healthy; last lines of its log:" >&2
docker compose --env-file "$env_file" logs --tail 30 soggiorno >&2
exit 1
