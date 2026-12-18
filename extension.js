import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

const SESSION = 'org.gnome.SessionManager';
const SESSION_PATH = '/org/gnome/SessionManager';
const LOGIND = 'org.freedesktop.login1';
const LOGIND_PATH = '/org/freedesktop/login1';
const LOGIND_MANAGER = 'org.freedesktop.login1.Manager';
const DISPLAY = 'org.gnome.Mutter.DisplayConfig';
const DISPLAY_PATH = '/org/gnome/Mutter/DisplayConfig';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const SHORTCUT = 'display-off-shortcut';
const INHIBIT_WHO = 'Display Off, Keep Awake';
const INHIBIT_REASON = 'Display off while keeping awake';
const INHIBIT_SUSPEND_AND_IDLE = 4 | 8;
const DISPLAY_ON = 0;
const DISPLAY_OFF = 3;
const ACTIVATION_DELAY_MS = 700;
const REOFF_DELAY_MS = 1500;
const MAX_REOFF_ATTEMPTS = 5;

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

function releaseSessionInhibitor(bus, cookie) {
    call(bus, SESSION, SESSION_PATH, SESSION, 'Uninhibit',
        new GLib.Variant('(u)', [cookie]));
}

function closeFd(fd) {
    if (fd === null || fd < 0)
        return;
    try {
        GLib.close(fd);
    } catch (error) {
        console.error('Display Off (close inhibitor FD):', error);
    }
}

function acquireLogindInhibitor(systemBus, onReply) {
    systemBus.call_with_unix_fd_list(
        LOGIND,
        LOGIND_PATH,
        LOGIND_MANAGER,
        'Inhibit',
        new GLib.Variant('(ssss)', ['sleep:idle', INHIBIT_WHO, INHIBIT_REASON, 'block']),
        new GLib.VariantType('(h)'),
        Gio.DBusCallFlags.NO_AUTO_START,
        -1,
        null,
        null,
        (connection, result) => {
            let fd = -1;
            try {
                const [reply, fdList] = connection.call_with_unix_fd_list_finish(result);
                const [fdIndex] = reply.deepUnpack();
                const fds = fdList?.steal_fds() ?? [];
                fd = fds[fdIndex] ?? -1;
                for (let i = 0; i < fds.length; i++) {
                    if (i !== fdIndex && fds[i] >= 0)
                        closeFd(fds[i]);
                }
            } catch (error) {
                console.error('Display Off (logind Inhibit):', error);
                onReply(-1);
                return;
            }
            onReply(fd);
        });
}

export default class DisplayOffAwake extends Extension {
    enable() {
        this._sessionBus = Gio.DBus.session;
        this._systemBus = Gio.DBus.system;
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

        this._displaySignal = this._sessionBus.signal_subscribe(DISPLAY, PROPERTIES,
            'PropertiesChanged', DISPLAY_PATH, DISPLAY, Gio.DBusSignalFlags.NONE,
            (_bus, _sender, _path, _iface, _signal, parameters) => {
                const state = this._state;
                if (!state?.offRequested)
                    return;

                const changes = parameters.get_child_value(1);
                const mode = changes.lookup_value('PowerSaveMode', null)?.deepUnpack();
                if (mode === DISPLAY_OFF) {
                    state.offObserved = true;
                    if (state.reoffTimer) {
                        GLib.Source.remove(state.reoffTimer);
                        state.reoffTimer = 0;
                    }
                } else if (mode === DISPLAY_ON && state.offObserved) {
                    // Spurious PowerSaveMode flickers (e.g. from gsd-power or DRM
                    // events) must not release inhibitors. Normal mouse/keyboard
                    // wake is handled by idleMonitor.add_user_active_watch().
                    if (!state.reoffTimer && state.reoffAttempts < MAX_REOFF_ATTEMPTS) {
                        state.reoffAttempts++;
                        state.reoffTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT,
                            REOFF_DELAY_MS, () => {
                                state.reoffTimer = 0;
                                if (this._state === state)
                                    setPowerMode(this._sessionBus, DISPLAY_OFF);
                                return GLib.SOURCE_REMOVE;
                            });
                    }
                }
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

        const sessionBus = this._sessionBus;
        const systemBus = this._systemBus;
        const state = {
            sessionCookie: null,
            sessionDone: false,
            logindFd: -1,
            logindDone: false,
            timer: 0,
            reoffTimer: 0,
            reoffAttempts: 0,
            watch: 0,
            offRequested: false,
            offObserved: false,
        };
        this._state = state;
        this._toggle.checked = true;

        const onInhibitorsSettled = () => {
            if (this._state !== state || !state.sessionDone || !state.logindDone)
                return;

            if (state.sessionCookie === null && state.logindFd < 0) {
                this._stop();
                Main.notify('Display Off', 'Could not keep the session awake.');
                return;
            }

            state.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ACTIVATION_DELAY_MS, () => {
                state.timer = 0;
                if (this._state !== state)
                    return GLib.SOURCE_REMOVE;

                state.watch = this._idleMonitor.add_user_active_watch(() => {
                    state.watch = 0; // Mutter removes this one-shot watch.
                    this._stop();
                });
                state.offRequested = true;
                setPowerMode(sessionBus, DISPLAY_OFF, result => {
                    if (this._state !== state)
                        return;
                    if (result) {
                        state.offObserved = true;
                    } else {
                        this._stop();
                        Main.notify('Display Off', 'Could not power off the displays.');
                    }
                });
                return GLib.SOURCE_REMOVE;
            });
        };

        call(sessionBus, SESSION, SESSION_PATH, SESSION, 'Inhibit',
            new GLib.Variant('(susu)', [this.uuid, 0, INHIBIT_REASON,
                INHIBIT_SUSPEND_AND_IDLE]), reply => {
                if (reply) {
                    const [cookie] = reply.deepUnpack();
                    if (this._state !== state) {
                        releaseSessionInhibitor(sessionBus, cookie);
                        return;
                    }
                    state.sessionCookie = cookie;
                }
                if (this._state !== state)
                    return;
                state.sessionDone = true;
                onInhibitorsSettled();
            });

        acquireLogindInhibitor(systemBus, fd => {
            if (this._state !== state) {
                closeFd(fd);
                return;
            }
            state.logindFd = fd;
            state.logindDone = true;
            onInhibitorsSettled();
        });
    }

    _stop() {
        const state = this._state;
        if (!state)
            return;

        this._state = null;
        if (state.timer)
            GLib.Source.remove(state.timer);
        if (state.reoffTimer)
            GLib.Source.remove(state.reoffTimer);
        if (state.watch)
            this._idleMonitor.remove_watch(state.watch);
        if (state.offRequested)
            setPowerMode(this._sessionBus, DISPLAY_ON);
        if (state.sessionCookie !== null)
            releaseSessionInhibitor(this._sessionBus, state.sessionCookie);
        if (state.logindFd >= 0) {
            const fd = state.logindFd;
            state.logindFd = -1;
            closeFd(fd);
        }
        this._toggle.checked = false;
    }

    disable() {
        Main.wm.removeKeybinding(SHORTCUT);
        if (this._displaySignal)
            this._sessionBus.signal_unsubscribe(this._displaySignal);
        this._displaySignal = 0;
        this._stop();
        this._toggle?.destroy();
        this._indicator?.destroy();
        this._toggle = null;
        this._indicator = null;
        this._settings = null;
        this._idleMonitor = null;
        this._sessionBus = null;
        this._systemBus = null;
    }
}
