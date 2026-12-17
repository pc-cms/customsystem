#!/bin/sh
set -eu
[ "$(id -u)" -eq 0 ] || { echo "Run from the authorized IBM host console as root." >&2; exit 1; }
[ "$(ps -p 1 -o comm= | tr -d ' ')" = systemd ] || { echo "systemd host required." >&2; exit 1; }
ip -o -4 address show | awk '{split($4, addr, "/"); if (addr[1] == "10.208.53.55") ok=1} END {exit !ok}' ||
    { echo "Target host IP 10.208.53.55 is not assigned here. Installation stopped." >&2; exit 1; }
[ -x /usr/bin/python3 ] || { echo "/usr/bin/python3 is required." >&2; exit 1; }

cd -- "$(dirname -- "$0")"
app=/opt/arusha-hikvision-collector/collector.py
file=/etc/systemd/system/arusha-hikvision-collector.service
config=/etc/arusha-hikvision-collector
for pair in "collector.py:$app" "arusha-hikvision-collector.service:$file"; do
    source_file=${pair%%:*}
    target_file=${pair#*:}
    if [ -L "$target_file" ] || { [ -e "$target_file" ] && ! cmp -s "$source_file" "$target_file"; }; then
        echo "Existing installation differs. Review its version before replacing files." >&2
        exit 1
    fi
done
for dir in /opt/arusha-hikvision-collector "$config"; do
    if [ -L "$dir" ]; then
        echo "Unexpected symbolic link in installation path." >&2
        exit 1
    fi
done
install -d -m 0755 -o root -g root /opt/arusha-hikvision-collector
install -d -m 0700 -o root -g root "$config"
[ -e "$app" ] || install -m 0644 -o root -g root collector.py "$app"
[ -e "$file" ] || install -m 0644 -o root -g root arusha-hikvision-collector.service "$file"
systemctl daemon-reload
echo "Installed arusha-hikvision-collector.service. First configure credentials on this console."
