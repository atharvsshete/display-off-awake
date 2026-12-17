import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

const SESSION = 'org.gnome.SessionManager';
const SESSION_PATH = '/org/gnome/SessionManager';
const DISPLAY = 'org.gnome.Mutter.DisplayConfig';
const DISPLAY_PATH = '/org/gnome/Mutter/DisplayConfig';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const SHORTCUT = 'display-off-shortcut';
const INHIBIT_SUSPEND_AND_IDLE = 4 | 8;
const DISPLAY_ON = 0;
const DISPLAY_OFF = 3;

function call(bus, name, path, iface, method, parameters, onReply = null) {
    // DisplayConfig belongs to the Shell process. A synchronous call would
    // block the main loop that must handle the request.
    bus.call(name, path, iface, method, parameters, null,
        Gio.DBusCallFlags.NO_AUTO_START, -1, null, (connection, result) => {
            let reply;
            try {
                reply = connection.call_finish(result);
            } catch (error) {
                console.error(`Display Off (${method}):`, error);
                onReply?.(null);
                return;
            }
            onReply?.(reply);
        });
}

function setPowerMode(bus, mode, onReply = null) {
    call(bus, DISPLAY, DISPLAY_PATH, PROPERTIES, 'Set',
        new GLib.Variant('(ssv)', [DISPLAY, 'PowerSaveMode',
            new GLib.Variant('i', mode)]), onReply);
}

function releaseInhibitor(bus, cookie) {
    call(bus, SESSION, SESSION_PATH, SESSION, 'Uninhibit',
        new GLib.Variant('(u)', [cookie]));
}

export default class DisplayOffAwake extends Extension {
    enable() {
        this._bus = Gio.DBus.session;
        this._idleMonitor = global.backend.get_core_idle_monitor();
        this._indicator = new SystemIndicator();
        this._toggle = new QuickToggle({
            title: 'Display Off',
            toggleMode: false,
            subtitle: 'Keep Awake',
            iconName: 'video-display-symbolic',
        });
        this._toggle.connect('clicked', () => {
            Main.panel.statusArea.quickSettings.menu.close();
            this._activate();
        });
        this._indicator.quickSettingsItems.push(this._toggle);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);

        this._displaySignal = this._bus.signal_subscribe(DISPLAY, PROPERTIES,
            'PropertiesChanged', DISPLAY_PATH, DISPLAY, Gio.DBusSignalFlags.NONE,
            (_bus, _sender, _path, _iface, _signal, parameters) => {
                const state = this._state;
                if (!state?.offRequested)
                    return;

                const changes = parameters.get_child_value(1);
                const mode = changes.lookup_value('PowerSaveMode', null)?.deepUnpack();
                if (mode === DISPLAY_OFF)
                    state.offObserved = true;
                else if (mode === DISPLAY_ON && state.offObserved)
                    this._stop();
            });

        this._settings = this.getSettings();
        Main.wm.addKeybinding(SHORTCUT, this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL,
            () => this._activate());
    }

    _activate() {
        if (this._state) {
            this._stop();
            return;
        }

        const bus = this._bus;
        const state = {cookie: null, timer: 0, watch: 0, offRequested: false,
            offObserved: false};
        this._state = state;
        this._toggle.checked = true;

        call(bus, SESSION, SESSION_PATH, SESSION, 'Inhibit',
            new GLib.Variant('(susu)', [this.uuid, 0, 'Display off while keeping awake',
                INHIBIT_SUSPEND_AND_IDLE]), reply => {
                if (!reply) {
                    if (this._state === state) {
                        this._stop();
                        Main.notify('Display Off', 'Could not keep the session awake.');
                    }
                    return;
                }

                const [cookie] = reply.deepUnpack();
                if (this._state !== state) {
                    releaseInhibitor(bus, cookie);
                    return;
                }

                state.cookie = cookie;
                state.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
                    state.timer = 0;
                    state.watch = this._idleMonitor.add_user_active_watch(() => {
                        state.watch = 0; // Mutter removes this one-shot watch.
                        this._stop();
                    });
                    state.offRequested = true;
                    setPowerMode(bus, DISPLAY_OFF, result => {
                        if (this._state !== state)
                            return;
                        if (result)
                            state.offObserved = true;
                        else {
                            this._stop();
                            Main.notify('Display Off', 'Could not power off the displays.');
                        }
                    });
                    return GLib.SOURCE_REMOVE;
                });
            });
    }

    _stop() {
        const state = this._state;
        if (!state)
            return;

        this._state = null;
        if (state.timer)
            GLib.Source.remove(state.timer);
        if (state.watch)
            this._idleMonitor.remove_watch(state.watch);
        if (state.offRequested)
            setPowerMode(this._bus, DISPLAY_ON);
        if (state.cookie !== null)
            releaseInhibitor(this._bus, state.cookie);
        this._toggle.checked = false;
    }

    disable() {
        Main.wm.removeKeybinding(SHORTCUT);
        if (this._displaySignal)
            this._bus.signal_unsubscribe(this._displaySignal);
        this._displaySignal = 0;
        this._stop();
        this._toggle?.destroy();
        this._indicator?.destroy();
        this._toggle = null;
        this._indicator = null;
        this._settings = null;
        this._idleMonitor = null;
        this._bus = null;
    }
}
