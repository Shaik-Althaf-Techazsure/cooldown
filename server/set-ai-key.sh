#!/usr/bin/env bash
# Saves the AI service key in server/.env without showing it, then restarts the server with it.
# Press Enter without a key to turn AI summaries off.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
[ -f .env ] || { echo "There is no .env here yet: copy .env.example to .env and fill it in first."; exit 1; }
read -rsp "Paste the AI key (it will not show), then press Enter: " key; echo
key="${key//[[:space:]]/}"
[[ "$key" =~ ^[A-Za-z0-9._-]*$ ]] || { echo "That does not look like a key. Nothing was changed."; exit 1; }
grep -v '^AI_API_KEY=' .env > .env.new || true
printf 'AI_API_KEY=%s\n' "$key" >> .env.new
mv .env.new .env
docker compose up -d api
if [ -n "$key" ]; then echo "Saved. Open a demo patient in the dashboard and choose Write a summary."; else echo "AI summaries are off."; fi
