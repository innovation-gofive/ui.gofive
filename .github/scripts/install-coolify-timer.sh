#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
node_bin="$(command -v node)"
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}"
user_units="$config_dir/systemd/user"
runner="$HOME/.local/share/ui-gofive/coolify-after-merge.mjs"
mkdir -p "$user_units"
install -D -m 600 "$repo_root/.github/scripts/coolify-after-merge.mjs" "$runner"

cat > "$user_units/ui-gofive-coolify.service" <<EOF
[Unit]
Description=Redeploy ui.gofive after a GitHub PR merges into main
ConditionPathExists=$config_dir/ui-gofive/coolify.env

[Service]
Type=oneshot
Environment=PATH=$(dirname "$node_bin"):$HOME/.local/bin:/snap/bin:/usr/local/bin:/usr/bin:/bin
Environment=XDG_CONFIG_HOME=$config_dir
Environment=XDG_STATE_HOME=${XDG_STATE_HOME:-$HOME/.local/state}
ExecStart=$node_bin $runner
TimeoutStartSec=60s
EOF

cat > "$user_units/ui-gofive-coolify.timer" <<'EOF'
[Unit]
Description=Look for merged ui.gofive pull requests every 30 seconds

[Timer]
OnCalendar=*-*-* *:*:00,30
AccuracySec=1s
Unit=ui-gofive-coolify.service

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now ui-gofive-coolify.timer
systemctl --user list-timers ui-gofive-coolify.timer
