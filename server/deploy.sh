#!/usr/bin/env bash
# Puts Cooldown Care on your own server over SSH, or updates it there. The server needs Docker with Compose.
#
#   ./deploy.sh user@server care.example.com     the name must already point at the server
#   ./deploy.sh user@203.0.113.7                 no name: uses 203-0-113-7.sslip.io, a free name for that address
#   ./deploy.sh --behind-proxy user@server care.example.com
#                                                the server already has a web server; point it at 127.0.0.1:8030
#
# It stops before changing anything if another program holds ports 80 or 443. The first run makes the passwords, in
# .env.live here (git ignores it) and .env on the server. Later runs keep the data and the server's .env.
set -euo pipefail
cd "$(dirname "$0")"
SSH="${SSH:-ssh}"
DIR="${DIR:-cooldown-care}"       # on the server, in the home folder
PORT="${PORT:-8030}"              # the website's port inside the server
proxy=no
if [ "${1:-}" = --behind-proxy ]; then proxy=yes; shift; fi
host="${1:?Say which server: ./deploy.sh user@server [name]}"
site="${2:-}"
[[ "$host" != -* && "$DIR" =~ ^[A-Za-z0-9._-]+$ && "$PORT" =~ ^[0-9]+$ ]] || { echo "That server, folder or port does not look right."; exit 1; }
if [ -z "$site" ]; then
  ip="$(ssh -G "$host" | awk '$1 == "hostname" { print $2 }')"
  [[ "$ip" =~ ^[0-9]+(\.[0-9]+){3}$ ]] || { echo "Add the website's name: ./deploy.sh $host care.example.com"; exit 1; }
  site="${ip//./-}.sslip.io"
fi
[[ "$site" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "The name must look like care.example.com, without https://."; exit 1; }
run() { $SSH "$host" "$@"; }

echo "1. Checking the server"
run "docker compose version >/dev/null 2>&1" || { echo "Docker with Compose is missing on $host, or this user may not use it."; exit 1; }
if [ $proxy = no ]; then
  busy="$(run "cd $DIR/server 2>/dev/null && [ -n \"\$(docker compose ps -q caddy 2>/dev/null)\" ] || ss -ltnH '( sport = :80 or sport = :443 )'")"
  [ -z "$busy" ] || { echo "Another program on $host already uses port 80 or 443. Nothing was changed."; echo "Use --behind-proxy, and add $site to that web server."; exit 1; }
fi

echo "2. Copying the files"
tar -C .. --exclude='__pycache__' -czf - server/app server/Dockerfile server/requirements.txt server/docker-compose.yml \
  server/docker-compose.https.yml server/set-ai-key.sh ml/risk/risk_v1.json ml/eyes/results.json | run "mkdir -p $DIR && tar -C $DIR -xzf -"
files=docker-compose.yml:docker-compose.https.yml
[ $proxy = no ] || files=docker-compose.yml
if [ ! -f .env.live ] && ! run "test -f $DIR/server/.env"; then
  secret() { head -c "$1" /dev/urandom | base64 | tr -dc 'A-Za-z0-9'; }
  (umask 077; cat > .env.live <<END
SITE=$site
COMPOSE_FILE=$files
API_BIND=127.0.0.1
API_PORT=$PORT
POSTGRES_PASSWORD=$(secret 48)
JWT_SECRET=$(secret 64)
DOCTOR_SIGNUP_CODE=$(secret 12)
DEMO_DOCTOR_EMAIL=demo@cooldown.care
DEMO_DOCTOR_PASSWORD=$(secret 18)
CORS_ORIGINS=*
$(grep -E '^AI_(BASE_URL|MODEL)=' .env.example)
AI_API_KEY=
END
  )
fi
run "test -f $DIR/server/.env" || run "umask 077; cat > $DIR/server/.env" < .env.live
run "cd $DIR/server && sed -i 's/^SITE=.*/SITE=$site/; s/^COMPOSE_FILE=.*/COMPOSE_FILE=$files/' .env"

echo "3. Starting it (the first time takes a few minutes)"
run "cd $DIR/server && docker compose up -d --build --quiet-pull 2>&1 | tail -4"
for _ in $(seq 30); do run "curl -fsS -m 3 127.0.0.1:$PORT/api/v1/health >/dev/null 2>&1" && up=yes && break; sleep 2; done
[ "${up:-}" = yes ] || { echo "It did not start. See: ssh $host 'cd $DIR/server && docker compose logs --tail 50 api'"; exit 1; }
if ! run "test -f $DIR/server/.seeded"; then
  echo "4. Adding the demo doctor and 24 demo patients"
  run "cd $DIR/server && export DEMO_DOCTOR_PASSWORD=\$(sed -n 's/^DEMO_DOCTOR_PASSWORD=//p' .env) && docker compose exec -T -e DEMO_DOCTOR_PASSWORD api python -m app.seed && touch .seeded"
fi

[ -z "${SKIP_PUBLIC_CHECK:-}" ] || exit 0
echo "5. Opening https://$site from here"
for _ in $(seq 20); do curl -fsS -m 5 "https://$site/api/v1/health" >/dev/null 2>&1 && ok=yes && break; sleep 3; done
if [ "${ok:-}" = yes ]; then
  echo "It is online: https://$site"
  echo "Sign-ins are in server/.env.live on this computer. Now set CARE_SITE in js/care.js to that address and build the app."
elif [ $proxy = yes ]; then
  echo "It runs on the server at 127.0.0.1:$PORT. Point $site at that in the server's web server, with HTTPS."
else
  echo "It runs on the server, but https://$site does not answer yet. Check that the name points at the server and that"
  echo "its firewall lets in ports 80 and 443."
  exit 1
fi
