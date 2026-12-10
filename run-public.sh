#!/bin/bash
# Runs the Django server on this PC and makes it public with ngrok (one-time setup: see README, "Use your PC as the server").
# Needs NGROK_DOMAIN=your-name.ngrok-free.app in backend/.env (your free fixed domain from the ngrok dashboard).
cd "$(dirname "$0")/backend"
DOMAIN=$(grep '^NGROK_DOMAIN=' .env | cut -d= -f2)
[ -n "$DOMAIN" ] || { echo "Add NGROK_DOMAIN=your-name.ngrok-free.app to backend/.env"; exit 1; }
# A secret key is needed when DEBUG=0. Make one the first time and keep it in .env.
grep -q '^SECRET_KEY=' .env || echo "SECRET_KEY=$(.venv/bin/python -c 'import secrets; print(secrets.token_urlsafe(60))')" >> .env

export DEBUG=0 ALLOWED_HOSTS="$DOMAIN,localhost,127.0.0.1" CSRF_TRUSTED_ORIGINS="https://$DOMAIN"
.venv/bin/python manage.py migrate --no-input
.venv/bin/python manage.py collectstatic --no-input >/dev/null
trap 'kill $(jobs -p) 2>/dev/null' EXIT
.venv/bin/gunicorn config.wsgi:application --bind 127.0.0.1:8001 --workers 2 --threads 4 --timeout 60 &
~/bin/ngrok http --url="$DOMAIN" 8001
