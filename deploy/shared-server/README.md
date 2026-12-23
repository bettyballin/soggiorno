# Soggiorno beside another site on one server

For a server that already runs another Docker Compose stack whose Caddy holds ports 80 and 443 (for example a map
project behind a password). Soggiorno gets its own container and its own address; the other stack's Caddy fetches the
certificate and passes the address on. Nothing tracked in the other project is changed: one override file is put
beside its `docker-compose.yml`.

On a server of its own, use the `docker-compose.yml` at the top of the repository instead (it brings its own Caddy).

## What ends up where (on the server)

| Path | What | Who writes it |
| --- | --- | --- |
| `~/soggiorno/` | the code, a copy of your working folder | `push.sh`, each time |
| `~/soggiorno-data/app.env` | settings and the secret | `up.sh` once, then you |
| `~/soggiorno-data/data/` | the database and its daily backups | the app |
| `~/soggiorno-data/uploads/` | photos, guests' documents, receipts | the app |
| `~/soggiorno-data/edge/Caddyfile` | the other Caddy's file with Soggiorno added | `join-caddy.sh` |
| `<other stack>/docker-compose.override.yml` | mounts that file and joins the app's network | `join-caddy.sh` |

`~/soggiorno-data` is the only thing worth a backup: `tar czf ~/soggiorno-$(date +%F).tgz -C ~ soggiorno-data`.
It holds guests' data, so keep copies encrypted and off the server.

## Steps

1. **Start the app** (from your computer, in the repository). It builds on the server and runs, reachable only from
   inside the server so far:
   ```bash
   deploy/shared-server/push.sh ubuntu@<server> --domain soggiorno.example.org
   ```
2. **Point the address at the server**: an A record (and AAAA, if the server has IPv6) for `soggiorno.example.org`.
   Wait until `dig +short soggiorno.example.org` answers with the server's address.
3. **Let the other Caddy serve it** (on the server, once). The other site is interrupted for a few seconds:
   ```bash
   ~/soggiorno/deploy/shared-server/join-caddy.sh ~/other-project/deploy
   ```
4. **Your own account.** Open `https://soggiorno.example.org/host` and choose *Create a host account*. The demo
   account cannot log in on a public address (`DEMO_LOGIN`). Then take the sample apartments over:
   ```bash
   docker exec -it soggiorno-soggiorno-1 node bin/adopt.js you@example.org --dry-run
   docker exec -it soggiorno-soggiorno-1 node bin/adopt.js you@example.org
   ```
   Both end with the list of host accounts: while registration is open, anybody who finds the address can make one.
5. **Close the door behind you**: in `~/soggiorno-data/app.env` set `LISTING_HOSTS=you@example.org` and
   `REGISTRATION=closed`, then run `~/soggiorno/deploy/shared-server/up.sh`. Closing stops new accounts; one that a
   stranger made before stays until you delete it, so look at the list from step 4 first.
6. **Mail**: add `SMTP_URL` and `MAIL_FROM` to `app.env` and run `up.sh` again, so that requests and reminders are
   really sent. Until then they are only written to the log.

Updates: `deploy/shared-server/push.sh ubuntu@<server>` again. The container is replaced; the app is away for a few
seconds. If `deploy/shared-server/Caddyfile` or `redirect.Caddyfile` changed, run `join-caddy.sh` again as in step 3. Logs: `docker logs -f soggiorno-soggiorno-1`.

## Things to know

- **An older address.** To let another address lead to the app (for example the one of the static copy), point its A
  record at the server, remove an AAAA record that points elsewhere, set `REDIRECT_FROM=old.example.org` in `app.env`
  and run `join-caddy.sh` again: http and https then answer with a permanent redirect, and links to the static copy's
  language folders (`/de/apartments/9-name/`) reach the same page here. A redirect at the domain's registrar often
  answers http only, because it has no certificate for the name.
- **Names.** The service is called `soggiorno`, never `app`: a container answers to its service name on every network
  it is on, and the other stack's Caddy looks up its own site as `app`.
- **The other project's updates** (`git pull`, `docker compose up -d --build app`) keep working: Compose reads the
  override file on its own. If that project changes its `Caddyfile`, its Caddy needs `docker compose up -d
  --force-recreate caddy` to read it, as before.
- **Undo.** In this order: delete `<other stack>/docker-compose.override.yml`, run
  `docker compose up -d --force-recreate caddy` there, then `docker compose --env-file ~/soggiorno-data/app.env down`
  in `~/soggiorno/deploy/shared-server`. While the override is there, the other Caddy needs the app's network and
  `~/soggiorno-data/edge/Caddyfile` to start: do not delete them first.
- **No pretend payments.** Without a Stripe key guests and tenants see no pay button here; the pretend checkout and
  the practice portal exist only on a local installation.
- **Memory.** The container may use up to 2 GB (`mem_limit`), which the text recognition of ID photos needs for a
  moment; idle it uses well under 100 MB.
- **Mail.** Many hosts block outgoing port 25 and some 465: use your mail provider's port 587 in `SMTP_URL`.
