#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
node_bin="$(command -v node)"
user_units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
runner="$HOME/.local/share/ui-gofive/issue-to-pr-local.mjs"
mkdir -p "$user_units"

node "$repo_root/.github/scripts/issue-to-pr-local.mjs" --init
install -D -m 600 "$repo_root/.github/scripts/issue-to-pr-local.mjs" "$runner"

cat > "$user_units/ui-gofive-issues.service" <<EOF
[Unit]
Description=Check new ui.gofive issues with Codex subscription
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=PATH=$HOME/.local/bin:$(dirname "$node_bin"):/snap/bin:/usr/local/bin:/usr/bin:/bin
Environment=XDG_STATE_HOME=${XDG_STATE_HOME:-$HOME/.local/state}
ExecStart=$node_bin $runner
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
