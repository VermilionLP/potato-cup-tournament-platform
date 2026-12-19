#!/usr/bin/env bash
# Sets up (or updates) the Discord bot on its own small server outside the
# mainland (the site's server cannot reach Discord). Ubuntu 22.04 / 24.04,
# run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/VermilionLP/potato-cup-tournament-platform/main/scripts/discord-bot-setup.sh -o setup.sh
#   bash setup.sh            # first time: Node, pnpm, PM2, code, apps/bot/.env
#   bash setup.sh --update   # later: newest code, restart the bot
#
# The bot is the same apps/bot as the QQ bots, with only DISCORD_* filled
# in; it calls the site over HTTPS (SITE_API_URL) with BOT_TOKEN, and never
# talks to WTApi (the site keeps that connection). Safe to run again: an
# existing .env is never overwritten. See apps/bot/README.md「Discord 机器人」.

set -euo pipefail

DIR="${BOT_DIR:-/opt/potato-cup}"
REPO_URL="${REPO_URL:-https://github.com/VermilionLP/potato-cup-tournament-platform.git}"
NODE_MAJOR=22
PNPM_VERSION=12.5.1
APP=potato-bot
ENV_FILE="$DIR/apps/bot/.env"

say() { printf '\n== %s\n' "$*"; }

[ "$(id -u)" = 0 ] || { echo "run as root (sudo bash $0)"; exit 1; }

install_node() {
  if command -v node > /dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MAJOR" ]; then
    echo "node $(node -v) already installed"
    return
  fi
  say "installing Node.js $NODE_MAJOR"
  local arch; arch=$(uname -m); [ "$arch" = x86_64 ] && arch=x64; [ "$arch" = aarch64 ] && arch=arm64
  local base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  local file; file=$(curl -fsSL "$base/SHASUMS256.txt" | awk -v a="linux-$arch.tar.xz" '$2 ~ a"$" {print $2; exit}')
  [ -n "$file" ] || { echo "could not find a Node.js $NODE_MAJOR build for $arch"; exit 1; }
  curl -fsSL "$base/$file" -o "/tmp/$file"
  (cd /tmp && curl -fsSL "$base/SHASUMS256.txt" | grep " $file\$" | sha256sum -c -)
  tar -xJf "/tmp/$file" -C /usr/local --strip-components=1
  rm -f "/tmp/$file"
  node -v
}

install_tools() {
  say "system packages"
  apt-get update -qq
  apt-get install -y -qq git curl xz-utils ca-certificates > /dev/null
  install_node
  say "pnpm $PNPM_VERSION and PM2"
  npm install -g --silent "pnpm@$PNPM_VERSION" pm2 > /dev/null
  pnpm -v
  pm2 -v
}

get_code() {
  if [ -d "$DIR/.git" ]; then
    say "updating the code in $DIR"
    git -C "$DIR" fetch --depth 1 origin main
    git -C "$DIR" reset --hard origin/main
  else
    say "downloading the code to $DIR"
    git clone --depth 1 "$REPO_URL" "$DIR"
  fi
  git -C "$DIR" log -1 --format='%h %s'
  say "installing the bot's packages"
  (cd "$DIR" && pnpm install --filter potato-cup-bot... --frozen-lockfile)
}

write_env() {
  if [ -f "$ENV_FILE" ]; then
    echo "$ENV_FILE exists, left as it is"
    return
  fi
  say "creating $ENV_FILE"
  umask 077
  cat > "$ENV_FILE" <<'EOF'
# Discord bot (apps/bot/README.md「Discord 机器人」). Only this section is
# filled in on this server: the QQ bots run on the site's server.

# The site, over HTTPS (this server is not the site's server).
SITE_API_URL=https://potatocup-warthunder.com
SITE_PUBLIC_URL=https://potatocup-warthunder.com
# Same value as BOT_TOKEN in apps/api/.env on the site's server.
BOT_TOKEN=

# Developer Portal -> your application -> Bot -> Reset Token.
DISCORD_TOKEN=
# Channel for match notices: right-click it -> Copy Channel ID (turn on
# Developer Mode in Discord's settings first). Empty: commands only.
DISCORD_NOTICE_CHANNEL=
# Optional: channel ID for the bot's log (commands, clicks, notices, warnings)
# and admin alerts. Empty: console log only.
DISCORD_LOG_CHANNEL=
# Optional: channel ID for results and final standings (empty: notice channel).
DISCORD_RESULT_CHANNEL=
# Optional: channel ID for the ranked ladder's vehicle of the day (empty: notice channel).
DISCORD_LADDER_CHANNEL=
DISCORD_LADDER_ROLE=
DISCORD_EVENT_ROLES=
EOF
}

start_bot() {
  if ! grep -q '^DISCORD_TOKEN=.\+' "$ENV_FILE" || ! grep -q '^BOT_TOKEN=.\+' "$ENV_FILE"; then
    say "next: fill in DISCORD_TOKEN, BOT_TOKEN and DISCORD_NOTICE_CHANNEL"
    echo "  nano $ENV_FILE"
    echo "then run this script again (bash $0) to start the bot."
    return
  fi
  say "checking the site"
  local site; site=$(grep '^SITE_API_URL=' "$ENV_FILE" | cut -d= -f2-)
  if curl -fsS --max-time 10 "$site/api/ping" > /dev/null; then echo "site API reachable: $site"; else echo "WARNING: $site/api/ping did not answer"; fi
  say "starting $APP"
  cd "$DIR/apps/bot"
  if pm2 describe "$APP" > /dev/null 2>&1; then
    pm2 restart "$APP" --update-env
  else
    pm2 start ecosystem.config.cjs
    pm2 startup systemd -u root --hp /root > /dev/null
  fi
  pm2 save > /dev/null
  sleep 8
  pm2 logs "$APP" --lines 15 --nostream
}

if [ "${1:-}" = "--update" ]; then
  get_code
  start_bot
  exit 0
fi

install_tools
get_code
write_env
start_bot
