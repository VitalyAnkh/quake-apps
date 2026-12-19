#!/usr/bin/env bash
# SPDX-License-Identifier: LGPL-3.0-or-later
# Copyright 2026 Quake Apps contributors
set -euo pipefail
umask 077

uuid=quake-apps@vitalyankh.github.io
driver=quake-smoke@local
base=$(cd -- "$(dirname -- "$0")" && pwd)
archive=${1:-"$base/../../$uuid.shell-extension.zip"}
stage=$(mktemp -d /tmp/quake-smoke.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
export QUAKE_TEST_ROOT="$stage"
export HOME="$stage/home" XDG_RUNTIME_DIR="$stage/runtime"
export XDG_CONFIG_HOME="$stage/config" XDG_CACHE_HOME="$stage/cache"
export XDG_STATE_HOME="$stage/state" XDG_DATA_HOME="$stage/data"
export GSETTINGS_BACKEND=keyfile XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME
# A session-activated GVFS metadata daemon can recreate the stage after EXIT.
export GIO_USE_VFS=local
export LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe LP_NUM_THREADS=2
export GTK_A11Y=none GSK_RENDERER=cairo
unset DISPLAY WAYLAND_DISPLAY XAUTHORITY DBUS_SESSION_BUS_ADDRESS DBUS_STARTER_ADDRESS
unset GNOME_SHELL_SESSION_MODE XDG_SESSION_ID SESSION_MANAGER AT_SPI_BUS_ADDRESS SSH_AUTH_SOCK

extensions="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$HOME" "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME" \
    "$XDG_DATA_HOME/applications" "$extensions/$driver"
unzip -q "$archive" -d "$extensions/$uuid"
glib-compile-schemas --strict "$extensions/$uuid/schemas"
cp "$base/metadata.json" "$base/extension.js" "$extensions/$driver/"
cp "$base/client.js" "$stage/"
printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=Quake Smoke' \
    "Exec=gjs -m $stage/client.js" 'StartupWMClass=org.example.QuakeSmoke' \
    > "$XDG_DATA_HOME/applications/org.example.QuakeSmoke.desktop"

gsettings set org.gnome.shell enabled-extensions "['$uuid', '$driver']"
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell welcome-dialog-last-shown-version '51.1'
gsettings set org.gnome.desktop.interface enable-animations true
for backend in ${QUAKE_TEST_BACKENDS:-wayland x11}; do
    case "$backend" in
        wayland|x11) ;;
        *) printf 'Unknown backend: %s\n' "$backend" >&2; exit 2 ;;
    esac
    export QUAKE_TEST_BACKEND="$backend"
    log="$stage/$backend.log"
    if ! timeout -k 5s 90s dbus-run-session -- gnome-shell --headless --virtual-monitor 960x600 \
        --wayland-display quake-smoke --force-animations > "$log" 2>&1 ||
        ! grep -q 'QUAKE-SMOKE PASS' "$log" || grep -Eq 'QUAKE-SMOKE FAIL|JS ERROR|Gjs-CRITICAL' "$log"; then
        tail -n 60 "$log" >&2
        exit 1
    fi
    grep 'QUAKE-SMOKE' "$log"
done
