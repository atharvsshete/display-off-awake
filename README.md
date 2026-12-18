# Display Off, Keep Awake

A lightweight GNOME Shell extension for **GNOME 49–51 (Wayland)** that powers off your display(s) **without locking the session** while **inhibiting idle and suspend** — ideal for letting background tasks, builds, or coding agents keep running with the screen off.

## Features

- **Quick Settings button:** One-click **Display Off (Keep Awake)** toggle in GNOME's top-right Quick Settings menu.
- **Keyboard shortcut:** Press **Super+Shift+F12** (configurable via GSettings).
- **Stays awake & unlocked:** Inhibits idle and suspend via both `org.gnome.SessionManager` and a `systemd-logind` (`org.freedesktop.login1`) `block` inhibitor, and powers off displays via Mutter's `org.gnome.Mutter.DisplayConfig` (`PowerSaveMode = 3`) without triggering the lock screen.
- **Instant wake on normal input:** Move the mouse/touchpad or press any key to wake the displays (`PowerSaveMode = 0`) and release the inhibitor.
- **GNOME 51 compliant:** Modern ESM extension, strictly synchronous `disable()`, non-blocking D-Bus calls, and zero deprecated APIs.

## Requirements

- GNOME Shell **49, 50, or 51** (Wayland)
- `glib-compile-schemas` (`glib2`)
- System `python3` with PyGObject (`python-gobject`) for the installer

## Installation

### From source

```bash
git clone https://github.com/atharvsshete/display-off-awake.git
cd display-off-awake
./install.sh
```

Log out and log back in on Wayland if GNOME Shell hasn't discovered the newly installed extension yet.

### Building a distributable `.zip` bundle

```bash
gnome-extensions pack --force --extra-source=LICENSE \
  --schema=schemas/org.gnome.shell.extensions.display-off-awake.gschema.xml
```

## Usage

- Open **Quick Settings** and click **Display Off**, or press **Super+Shift+F12**.
- After a 700 ms grace delay (so the triggering click/keypress doesn't immediately wake the panel), all connected displays power off.
- Move the mouse or press any key to wake the displays and release the inhibitor.

### Customize the shortcut

```bash
gsettings --schemadir "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/display-off-awake@atharvsshete.github.com/schemas" \
  set org.gnome.shell.extensions.display-off-awake display-off-shortcut "['<Super><Shift>F11']"
```

Pass `"[]"` to disable the shortcut.

## Uninstall

```bash
gnome-extensions disable display-off-awake@atharvsshete.github.com
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/display-off-awake@atharvsshete.github.com"
```

## License

Licensed under the [GNU General Public License v3.0 or later](LICENSE).
