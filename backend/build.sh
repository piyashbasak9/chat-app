#!/usr/bin/env bash
# Runs on Render at every deploy. (The database is not reachable during the build, so migrations run at startup.)
set -o errexit
pip install -r requirements.txt
python manage.py collectstatic --no-input
