#!/usr/bin/env bash
# Runs ON THE SERVER, after up.sh and after the app's address points at this server (DNS): lets the Caddy of the
# other stack serve Soggiorno too. Run it again after this folder's Caddyfile or REDIRECT_FROM in app.env changed.
#   deploy/shared-server/join-caddy.sh ~/other-project/deploy
# It puts an override file into that folder (nothing tracked there is changed), checks the combined Caddyfile and
# then renews the Caddy container, which interrupts the other site for a few seconds; where only the Caddyfile changed,
# the running Caddy reads it without an interruption. The certificates are fetched by Caddy itself. If a check fails, everything is left as it was.
# To undo: delete docker-compose.override.yml there and run "docker compose up -d --force-recreate caddy".
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export SOGGIORNO_HOME="${SOGGIORNO_HOME:-$HOME/soggiorno-data}"
other="${1:?name the folder of the other stack (the one with its docker-compose.yml and Caddyfile)}"
other="$(cd "$other" && pwd)"
[ -f "$other/docker-compose.yml" ] && [ -f "$other/Caddyfile" ] || { echo "$other has no docker-compose.yml and Caddyfile" >&2; exit 2; }
domain="$(sed -n 's/^DOMAIN=//p' "$SOGGIORNO_HOME/app.env")"
[ -n "$domain" ] || { echo "no DOMAIN in $SOGGIORNO_HOME/app.env: run up.sh first" >&2; exit 2; }
# an older address that is to lead to the app (optional)
from="$(sed -n 's/^REDIRECT_FROM=//p' "$SOGGIORNO_HOME/app.env")"
case "$from" in *[!A-Za-z0-9.-]*|.*|*.|-*) echo "REDIRECT_FROM is not a host name: $from" >&2; exit 2 ;; esac
[ "$from" != "$domain" ] || { echo "REDIRECT_FROM is the app's own address" >&2; exit 2; }
docker network inspect soggiorno_edge >/dev/null 2>&1 || { echo "the app's network is missing: run up.sh first" >&2; exit 2; }
override="$other/docker-compose.override.yml"
mark="# written by soggiorno's join-caddy.sh: do not edit, run that script again"
if [ -f "$override" ] && [ "$(head -n 1 "$override")" != "$mark" ]; then
  echo "$override exists and was not written by this script. Compose reads only one override file by itself:" >&2
  echo "move its settings into $other/docker-compose.yml (or remove it), then run this again." >&2
  exit 2
fi

# The new Caddyfile has to be in its place to be checked, and a Caddy that already runs has that very file mounted:
# keep the old one and put it back if anything below fails. (Written with cat >, so the mounted file stays the same file.)
live="$SOGGIORNO_HOME/edge/Caddyfile"; had=""; ok=""
if [ -f "$live" ]; then cp -p "$live" "$live.prev"; had=1; fi
undo() {
  [ -n "$ok" ] && return
  if [ -n "$had" ]; then cat "$live.prev" > "$live"; else rm -f "$live"; fi
  rm -f "$override.new"
  echo "nothing was changed" >&2
}
trap undo EXIT
{ cat "$here/Caddyfile"; if [ -n "$from" ]; then sed "s|REDIRECT_FROM_HERE|$from|" "$here/redirect.Caddyfile"; fi; } > "$live"
{ echo "$mark"; sed -e "s|SOGGIORNO_DOMAIN_HERE|$domain|" -e "s|SOGGIORNO_HOME_HERE|$SOGGIORNO_HOME|" "$here/caddy.override.yml"; } > "$override.new"

cd "$other"
# 1. does Compose accept the two files together?  2. does Caddy accept the combined Caddyfile, with that stack's own settings?
docker compose -f docker-compose.yml -f "$override.new" config --quiet
docker compose -f docker-compose.yml -f "$override.new" run --rm --no-deps -T --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
same=""; if cmp -s "$override.new" "$override"; then same=1; fi
mv "$override.new" "$override"
ok=1
# the same container settings: the running Caddy reads the file again and keeps serving (it keeps the old one if it
# cannot). Otherwise, or where it cannot be reached, only the Caddy is made anew: it reads the file at its start.
if [ -n "$same" ] && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then :
else docker compose up -d --no-deps --force-recreate caddy; fi
echo "Caddy now serves https://$domain as well. It fetches the certificate itself; this can take a minute."
if [ -n "$from" ]; then echo "https://$from leads there."; fi
