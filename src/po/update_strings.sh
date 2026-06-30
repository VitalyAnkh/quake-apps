#!/bin/sh
set -e

SCRIPTDIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOTDIR=$(CDPATH= cd -- "$SCRIPTDIR/../.." && pwd)
POTFILE=$SCRIPTDIR/Quake-Terminal.pot

cd "$ROOTDIR"
xgettext --from-code=UTF-8 -k_ -kN_ -o "$POTFILE" --files-from="$SCRIPTDIR/POTFILES.in"

for fn in "$SCRIPTDIR"/*.po; do
    msgmerge --backup=none -U "$fn" "$POTFILE"
done
