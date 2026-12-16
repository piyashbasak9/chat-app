#!/bin/bash
# Builds the Android APK in Expo's cloud (free). Asks you to log in to your Expo account the first time.
#   ./build-apk.sh        the app to install and share (talks to the live server)
#   ./build-apk.sh dev    a development build: like Expo Go, but with calls. Talks to the server on your PC.
cd "$(dirname "$0")/mobile"
if ! command -v node >/dev/null; then
  NODE_HOME=$(echo ../backend/.venv/lib/python3*/site-packages/nodejs_wheel)
  export PATH="$PWD/$NODE_HOME/bin:$PATH"
fi
export NODE_OPTIONS="--dns-result-order=ipv4first"
EAS="node $(dirname "$(command -v node)")/../lib/node_modules/npm/bin/npm-cli.js exec --yes eas-cli --"
$EAS whoami >/dev/null 2>&1 || $EAS login
if [ "$1" = "dev" ]; then PROFILE=development; else PROFILE=apk; fi
$EAS build --platform android --profile $PROFILE
