# Display Off, Keep Awake

A local GNOME Shell extension for Wayland on GNOME 49–51. It asks GNOME Session Manager to inhibit idle and suspend, then powers off the displays through Mutter after a 700 ms grace period. Mouse or keyboard activity wakes the displays and releases the inhibitor.

## Install and use

Run `./install.sh` as your desktop user. The installer requires GLib's schema compiler and system Python with PyGObject. It installs the extension under `~/.local/share/gnome-shell/extensions/` (or `$XDG_DATA_HOME/gnome-shell/extensions/`) and adds it to GNOME's enabled extensions. Log out and back in if the running Shell has yet to discover it or is still using a previously installed version.

Choose **Display Off** in Quick Settings or press **Super+Shift+F12**. Move the mouse or press a key to wake the displays. The session stays unlocked. The Mutter setting applies to all connected displays, including external monitors. Display power-off depends on the compositor and hardware supporting it. Explicit suspension and lid-close behavior can depend on system policy.

To change the shortcut, run:

```sh
gsettings --schemadir "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/display-off-awake@local/schemas" \
  set org.gnome.shell.extensions.display-off-awake display-off-shortcut "['<Super><Shift>F11']"
```

Use `"[]"` to clear the shortcut. Run `gnome-extensions disable display-off-awake@local` to disable the extension.
