#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
node_bin="$(command -v node)"
user_units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
runner_dir="$HOME/.local/share/ui-gofive"
browser_cache="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
mkdir -p "$user_units"

node "$repo_root/.github/scripts/issue-to-pr-local.mjs" --init
mkdir -p "$runner_dir"
npm install --prefix "$runner_dir" --no-save --no-package-lock --ignore-scripts --no-audit --no-fund playwright@1.60.0
PLAYWRIGHT_BROWSERS_PATH="$browser_cache" "$node_bin" "$runner_dir/node_modules/playwright/cli.js" install chromium
install -m 600 "$repo_root/.github/scripts/issue-to-pr-local.mjs" "$repo_root/.github/scripts/issue-ui-evidence.mjs" "$runner_dir/"

cat > "$user_units/ui-gofive-issues.service" <<EOF
[Unit]
Description=Check new ui.gofive issues with Codex subscription
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=PATH=$HOME/.local/bin:$(dirname "$node_bin"):/snap/bin:/usr/local/bin:/usr/bin:/bin
Environment=XDG_STATE_HOME=${XDG_STATE_HOME:-$HOME/.local/state}
Environment=PLAYWRIGHT_BROWSERS_PATH=$browser_cache
ExecStart=$node_bin $runner_dir/issue-to-pr-local.mjs
TimeoutStartSec=3h
EOF

cat > "$user_units/ui-gofive-issues.timer" <<EOF
[Unit]
Description=Check new ui.gofive issues every hour

[Timer]
OnCalendar=hourly
Persistent=true
Unit=ui-gofive-issues.service

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now ui-gofive-issues.timer
systemctl --user list-timers ui-gofive-issues.timer
