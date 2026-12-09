#!/bin/bash
# Builds the Android APK in Expo's cloud (free). Asks you to log in to your Expo account the first time.
cd "$(dirname "$0")/mobile"
if ! command -v node >/dev/null; then
  NODE_HOME=$(echo ../backend/.venv/lib/python3*/site-packages/nodejs_wheel)
  export PATH="$PWD/$NODE_HOME/bin:$PATH"
fi
EAS="node $(dirname "$(command -v node)")/../lib/node_modules/npm/bin/npm-cli.js exec --yes eas-cli --"
$EAS whoami >/dev/null 2>&1 || $EAS login
$EAS build --platform android --profile apk
