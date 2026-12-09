#!/bin/bash
# Starts the Expo app. Uses your own Node if installed, otherwise the one inside backend/.venv.
cd "$(dirname "$0")/mobile"
if command -v node >/dev/null; then
  NODE=node
else
  NODE_HOME=$(echo ../backend/.venv/lib/python3*/site-packages/nodejs_wheel)
  NODE="$NODE_HOME/bin/node"
  export PATH="$PWD/$NODE_HOME/bin:$PATH"
fi
[ -d node_modules ] || $NODE "$(dirname "$NODE")/../lib/node_modules/npm/bin/npm-cli.js" install
REACT_NATIVE_PACKAGER_HOSTNAME=$(hostname -I | awk '{print $1}') $NODE node_modules/expo/bin/cli start --lan
