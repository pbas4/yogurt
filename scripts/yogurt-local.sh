#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Prefer the project's Node version, including when a newer one is the shell default.
for bin in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v24.*/bin; do
  if [ -x "$bin/corepack" ]; then PATH="$bin:$PATH"; fi
done
export PATH
exec node scripts/local-mac.mjs "$@"
