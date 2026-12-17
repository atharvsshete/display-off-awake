#!/bin/sh
set -eu

src=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
uuid=display-off-awake@atharvsshete.github.com
dest=${XDG_DATA_HOME:-"$HOME/.local/share"}/gnome-shell/extensions/$uuid

glib-compile-schemas --strict --dry-run "$src/schemas"
install -d "$dest/schemas"
install -m 644 "$src/metadata.json" "$src/extension.js" "$dest/"
install -m 644 "$src/schemas/org.gnome.shell.extensions.display-off-awake.gschema.xml" "$dest/schemas/"
glib-compile-schemas --strict "$dest/schemas"

# Preserve the order and contents of the existing enabled extensions list.
/usr/bin/python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio

settings = Gio.Settings.new("org.gnome.shell")
uuid = sys.argv[1]
enabled = settings.get_strv("enabled-extensions")
if uuid not in enabled:
    if not settings.set_strv("enabled-extensions", [*enabled, uuid]):
        sys.exit("Could not update org.gnome.shell enabled-extensions")
    Gio.Settings.sync()
PY

printf 'Installed %s\n' "$dest"
