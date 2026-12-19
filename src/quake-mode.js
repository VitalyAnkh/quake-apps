/*
 * Quake Apps for GNOME Shell 45+
 * Copyright 2025 Diego Dario
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * If this extension breaks your desktop you get to keep all of the pieces...
 */

import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Shell from "gi://Shell";
import Meta from "gi://Meta";
import { gettext as _ } from "resource:///org/gnome/shell/extensions/extension.js";
import { PACKAGE_VERSION } from "resource:///org/gnome/shell/misc/config.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";
import { buildLaunchCommand } from "./launch-command.js";
import { WindowStateRestorer } from "./window-state-restorer.js";
import { selectNewWindow } from "./window-selection.js";

const SHELL_VERSION = Number.parseInt(PACKAGE_VERSION.split(".")[0]);

const STARTUP_TIMER_IN_SECONDS = 30;

const _DEBUG = false;

/**
 * Identifies a local process across window withdrawals without retaining it.
 *
 * @param {number} pid - PID reported by Mutter, or zero if unknown.
 * @returns {string|null} Linux process start time, or null after exit.
 */
function processStartTime(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    const [, bytes] = GLib.file_get_contents(`/proc/${pid}/stat`);
    const stat = new TextDecoder().decode(bytes);
    // comm can contain spaces and parentheses; starttime is field 22.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" ? null : (fields[19] ?? null);
  } catch {
    return null;
  }
}

/**
 * Helper function for debug logging.
 *
 * @param {string} message - The message to log.
 */
function _log(message) {
  if (_DEBUG) {
    console.log(message);
  }
}

/**
 * Checks if the given window is a wl-clipboard window (wl-copy or wl-paste) running under Wayland.
 *
 * This function verifies the window's client type, title, and command line to determine
 * if it is a wl-clipboard instance. Used to avoid interfering with clipboard popups.
 *
 * @param {Meta.Window} win - The window to check.
 * @returns {boolean} True if the window is a wl-clipboard window, false otherwise.
 */
export function is_wlclipboard(win) {
  if (!win) return false;

  if (win.get_client_type() !== Meta.WindowClientType.WAYLAND) return false;

  if (win.title !== "wl-clipboard") return false;

  const pid = win.get_pid();

  try {
    const [, bytes] = GLib.file_get_contents(`/proc/${pid}/cmdline`);
    const argv0_bytes = bytes.slice(0, bytes.indexOf(0));
    const argv0 = new TextDecoder().decode(argv0_bytes);
    return ["wl-copy", "wl-paste"].includes(GLib.path_get_basename(argv0));
  } catch {
    return false;
  }
}

/**
 * Quake Mode Module
 *
 * This module provides a Quake mode for managing an app window with animations and specific behavior.
 * It allows showing and hiding an app window with animation effects.
 *
 * @module QuakeMode
 */
export const QuakeMode = class {
  static LIFECYCLE = {
    READY: "READY",
    STARTING: "STARTING",
    RUNNING: "RUNNING",
    DEAD: "DEAD",
  };

  /**
   * Creates a new QuakeMode instance.
   *
   * @param {Shell.App} app - The application instance.
   * @param {object} profile - Normalized profile configuration.
   * @param {import("./shell-patch-coordinator.js").ShellPatchCoordinator} patchCoordinator - Shared shell patch coordinator.
   * @param {import("./client-registry.js").ClientRegistry} clients - Session client identities.
   */
  constructor(app, profile, patchCoordinator, clients) {
    _log(
      `*** QuakeApps@constructor - IsWayland = ${SHELL_VERSION >= 50 || Meta.is_wayland_compositor()} ***`
    );
    _log(`*** QuakeApps@constructor - App = ${app.get_name()} ***`);

    /**
     *@type {Shell.App}
     */
    this._app = app;
    this._profile = profile;
    this._patchCoordinator = patchCoordinator;
    this._windowStateRestorer = new WindowStateRestorer({
      warn: (message) => _log(message),
    });
    this._clients = clients;
    this._resumeNotice = null;
    this._internalState = QuakeMode.LIFECYCLE.READY;

    this._cancelLaunch = null;
    this._appWindowUnmanagedId = null;
    this._appWindowFocusId = null;
    this._slide = null;

    /**
     *@type {Meta.Window}
     */
    this._appWindow = null;
    this._registeredActor = null;
    this._isTaskbarConfigured = null;
  }

  /**
   * Updates this instance with the latest normalized profile config.
   *
   * @param {object} profile - Updated normalized profile configuration.
   * @returns {void}
   */
  updateProfile(profile) {
    this._profile = profile;
    if (!profile.window.autoHide && this._slide?.kind === "auto-hide") {
      this._cancelSlide();
    }

    const appWindow = this.appWindow;
    const actor = appWindow?.get_compositor_private();

    if (actor) {
      this._registerActor(actor);
    }

    if (!appWindow) {
      return;
    }

    this._fitAppWindowToMainMonitor();
    this._handleAlwaysOnTop();
    this._configureSkipTaskbarProperty();
  }

  get windowConfig() {
    return this._profile.window;
  }

  get appWindow() {
    return this._appWindow;
  }

  get actor() {
    return this.appWindow?.get_compositor_private() ?? null;
  }

  get monitorDisplayScreenIndex() {
    switch (this.windowConfig.monitorMode) {
      case "leftmost":
        return this._getMonitorIndexByPosition("leftmost");

      case "center":
        return this._getMonitorIndexByPosition("center");

      case "rightmost":
        return this._getMonitorIndexByPosition("rightmost");

      case "current":
        return Shell.Global.get().display.get_current_monitor();

      case "primary":
        return Shell.Global.get().display.get_primary_monitor();
    }

    const userSelectionDisplayIndex = this.windowConfig.monitorScreen;
    const availableDisplaysIndexes =
      Shell.Global.get().display.get_n_monitors() - 1;

    if (
      userSelectionDisplayIndex >= 0 &&
      userSelectionDisplayIndex <= availableDisplaysIndexes
    ) {
      return userSelectionDisplayIndex;
    }

    return Shell.Global.get().display.get_primary_monitor();
  }

  /**
   * Gets the monitor index by physical position on the X axis.
   *
   * @param {"leftmost" | "center" | "rightmost"} position - Desired position
   * @returns {number} The monitor index matching that position
   */
  _getMonitorIndexByPosition(position) {
    const sorted = [...Main.layoutManager.monitors].sort((a, b) => a.x - b.x);

    if (position === "leftmost") {
      return sorted[0].index;
    }

    if (position === "rightmost") {
      return sorted[sorted.length - 1].index;
    }

    if (position === "center") {
      return sorted[Math.floor(sorted.length / 2)].index;
    }

    return Shell.Global.get().display.get_primary_monitor();
  }

  /**
   * Registers the current actor with the shared shell patch coordinator.
   *
   * @param {object|null} actor - Window actor to register.
   * @returns {void}
   */
  _registerActor(actor) {
    if (!actor || !this._patchCoordinator) {
      return;
    }

    if (this._registeredActor && this._registeredActor !== actor) {
      this._unregisterRegisteredActor();
    }

    this._patchCoordinator.registerActor(
      actor,
      this.windowConfig.animationTime
    );
    this._registeredActor = actor;
  }

  /**
   * Unregisters the stored actor from the shared shell patch coordinator.
   *
   * @returns {void}
   */
  _unregisterRegisteredActor() {
    if (!this._registeredActor || !this._patchCoordinator) {
      return;
    }

    this._patchCoordinator.unregisterActor(this._registeredActor);
    this._registeredActor = null;
  }

  /** Disconnects the display listener and drops bookkeeping for this window. */
  _forgetWindow() {
    if (this._appWindowFocusId) {
      Shell.Global.get().display.disconnect(this._appWindowFocusId);
      this._appWindowFocusId = null;
    }
    if (this._appWindowUnmanagedId) {
      this._appWindow.disconnect(this._appWindowUnmanagedId);
      this._appWindowUnmanagedId = null;
    }
    this._unregisterRegisteredActor();
    this._appWindow = null;
    this._windowStateRestorer.clear();
    this._isTaskbarConfigured = null;
  }

  /** Mutter may have disposed the native actor before emitting unmanaged. */
  _onWindowUnmanaged() {
    this._slide = null;
    this._forgetWindow();
    this._internalState = QuakeMode.LIFECYCLE.READY;
  }

  /** Releases a live window when its profile or the extension is disabled. */
  destroy() {
    this._dismissResumeNotice();
    this._cancelLaunch?.();
    this._cancelSlide();
    this._windowStateRestorer.restore(this._appWindow);
    this._forgetWindow();
    this._clients = null;
    this._app = null;
    this._internalState = QuakeMode.LIFECYCLE.DEAD;
  }

  /**
   * Toggles the visibility of the app window with animations.
   *
   * @param {boolean} [allowLaunch] - Explicit approval for this attempt only.
   * @returns {Promise<void>} A promise that resolves when the toggle operation is complete.
   */
  async toggle(allowLaunch = false) {
    if (!this._app || this._internalState === QuakeMode.LIFECYCLE.STARTING) return;
    if (!this.appWindow) {
      try {
        await this._launchAppWindow(allowLaunch);
      } catch (error) {
        if (this._app) {
          console.warn(
            `Quake Apps: could not open ${this._profile.appId}: ${error.message}`
          );
          if (this._appWindow) this.destroy();
          else this._internalState = QuakeMode.LIFECYCLE.READY;
        }
      }
      return;
    }

    if (!this._isTaskbarConfigured) {
      this._configureSkipTaskbarProperty();
    }

    if (this._slide?.kind === "hide" || this._slide?.kind === "auto-hide") {
      this._cancelSlide();
      Main.activateWindow(this.appWindow);
      return;
    }
    if (!this.appWindow.minimized && this.appWindow.has_focus()) {
      return this._hideAppWithAnimationBottomUp();
    }

    this._fitAppWindowToMainMonitor();
    if (this.appWindow.minimized || this.appWindow.is_hidden()) {
      return this._showAppWithAnimationTopDown();
    }

    Main.activateWindow(this.appWindow);
  }

  /** Close only the prompt owned by this mode. */
  _dismissResumeNotice() {
    const notice = this._resumeNotice;
    this._resumeNotice = null;
    notice?.destroy();
  }

  /** A live process may have withdrawn its windows or closed the last one. */
  _offerLaunch() {
    if (this._resumeNotice) return;
    const title = this._app.get_name();
    const body = _("The app is still running. Show its hidden windows to resume your session.");
    const modern = typeof MessageTray.getSystemSource === "function";
    const source = modern ? MessageTray.getSystemSource() : new MessageTray.SystemNotificationSource();
    if (!modern) Main.messageTray.add(source);
    const notice = modern
      ? new MessageTray.Notification({ source, title, body, isTransient: true })
      : new MessageTray.Notification(source, title, body);
    if (!modern) notice.setTransient(true);
    this._resumeNotice = notice;
    notice.connect("destroy", () => {
      if (this._resumeNotice === notice) this._resumeNotice = null;
    });
    notice.addAction(_("Launch Anyway"), () => {
      if (this._resumeNotice !== notice || !this._app || this.appWindow) return;
      // The notification owns its destruction when an action is activated.
      this._resumeNotice = null;
      this.toggle(true).catch(error => console.warn(`Quake Apps: ${error}`));
    });
    if (modern) source.addNotification(notice);
    else source.showNotification(notice);
  }

  /**
   * Adopts an existing normal window or waits for a cold/custom launch.
   *
   * @param {boolean} [allowLaunch] - User requested activation even if the old process lives.
   * @returns {Promise<void>} Resolves once the new window is shown.
   */
  async _launchAppWindow(allowLaunch = false) {
    this._internalState = QuakeMode.LIFECYCLE.STARTING;
    const app = this._app;
    const wm = Shell.Global.get().window_manager;
    const before = app.get_windows();
    const custom = this._profile.launchArgs.trim();
    // X11 clients can withdraw every window and appear STOPPED to Shell.
    const client = this._clients.lookup(this._profile);
    if (!before.length && client) {
      if (processStartTime(client.pid) !== client.start) {
        this._clients.remember(this._profile, null);
      } else if (!allowLaunch) {
        this._internalState = QuakeMode.LIFECYCLE.READY;
        this._offerLaunch();
        return;
      }
    }
    this._dismissResumeNotice();
    // Shell may associate a window with its application before or after map.
    const mapped = new WeakSet();
    let appId = 0;
    let mapId = 0;
    let timerId = 0;
    const cleanup = () => {
      if (appId) app.disconnect(appId);
      if (mapId) wm.disconnect(mapId);
      if (timerId) GLib.Source.remove(timerId);
      appId = mapId = timerId = 0;
      this._cancelLaunch = null;
    };

    let win;
    try {
      win = await new Promise((resolve, reject) => {
        const check = () => {
          const candidates = app.get_windows().filter((candidate) => {
            if (candidate.get_window_type() !== Meta.WindowType.NORMAL ||
                candidate.get_transient_for()) return false;
            const actor = candidate.get_compositor_private();
            if (!actor) return false;
            return mapped.has(actor) || actor.is_mapped() || candidate.minimized ||
              !candidate.located_on_workspace(Shell.Global.get().workspace_manager.get_active_workspace());
          });
          // Shell orders windows by workspace, visibility and recent use.
          const candidate = custom ? selectNewWindow(before, candidates) : candidates[0];
          if (candidate) resolve(candidate);
          return !!candidate;
        };

        this._cancelLaunch = () => {
          cleanup();
          reject(new Error("Launch cancelled"));
        };
        appId = app.connect("windows-changed", check);
        mapId = wm.connect("map", (_wm, actor) => {
          mapped.add(actor);
          check();
        });
        timerId = GLib.timeout_add_seconds(
          GLib.PRIORITY_DEFAULT,
          STARTUP_TIMER_IN_SECONDS,
          () => {
            timerId = 0;
            reject(new Error("Timed out waiting for an application window"));
            return GLib.SOURCE_REMOVE;
          }
        );

        if (check()) return;
        if (custom) {
          const exec = app.get_app_info().get_string("Exec");
          if (!exec)
            throw new Error(
              "Custom launch arguments require a desktop Exec entry"
            );
          const [, argv] = GLib.shell_parse_argv(
            buildLaunchCommand(exec, this._profile.launchArgs)
          );
          // The timeout owns the window wait, never the application's lifetime.
          Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
        } else if (!before.length && app.state === Shell.AppState.STOPPED) {
          app.activate();
        }
        check();
      });
    } finally {
      cleanup();
    }
    if (!this._app) return;

    const actor = win.get_compositor_private();
    if (!actor || !app.get_windows().includes(win))
      throw new Error("Window disappeared during startup");
    this._appWindow = win;
    if (!custom) {
      const pid = win.get_pid();
      const start = processStartTime(pid);
      this._clients.remember(this._profile, start ? { pid, start } : null);
    }
    this._registerActor(actor);
    this._appWindowUnmanagedId = win.connect("unmanaged", () => this._onWindowUnmanaged());
    this._configureSkipTaskbarProperty();
    this._handleAlwaysOnTop();
    this._windowStateRestorer.recordBeforeStick(win);
    win.stick();
    this._windowStateRestorer.recordStickMutation(win);
    this._fitAppWindowToMainMonitor();
    this._internalState = QuakeMode.LIFECYCLE.RUNNING;
    this._showAppWithAnimationTopDown();
    this._appWindowFocusId = Shell.Global.get().display.connect(
      "notify::focus-window",
      (source) => this._handleHideOnFocusLoss(source)
    );
  }

  /** Cancels only the translation transition started by this instance. */
  _cancelSlide() {
    const slide = this._slide;
    if (!slide) return;
    this._slide = null; // Removing a transition may call onStopped synchronously.

    const current = slide.actor.get_transition("translation-y");
    if (current && current !== slide.transition) return;
    if (current) slide.actor.remove_transition("translation-y");
    slide.actor.translation_y = slide.restY;
  }

  /**
   * Runs one slide and restores the original offset on completion or cancellation.
   *
   * @param {Meta.WindowActor} actor - Actor owned by the profile.
   * @param {string} kind - Show or hide request.
   * @param {Function} [onComplete] - Action for a successfully completed slide.
   */
  _startSlide(actor, kind, onComplete) {
    this._cancelSlide();
    const slide = { actor, kind, restY: actor.translation_y, transition: null };
    this._slide = slide;
    const showing = kind === "show";
    if (showing) actor.translation_y = slide.restY - actor.height;
    actor.ease({
      mode: showing ? Clutter.AnimationMode.EASE_IN_QUAD : Clutter.AnimationMode.EASE_OUT_QUAD,
      translation_y: showing ? slide.restY : slide.restY - actor.height,
      duration: this.windowConfig.animationTime,
      onStopped: (finished) => {
        if (this._slide !== slide) return;
        this._slide = null;
        actor.translation_y = slide.restY;
        if (finished) onComplete?.();
      },
    });
    // No transition is created for zero duration or when animations are disabled.
    if (this._slide === slide) slide.transition = actor.get_transition("translation-y");
  }

  /** Activates the window and slides it into view. */
  _showAppWithAnimationTopDown() {
    const actor = this.actor;
    const parent = actor?.get_parent();
    if (!parent) return;
    parent.set_child_above_sibling(actor, null);
    if (actor.meta_window.minimized) {
      Main.wm.skipNextEffect(actor);
      actor.meta_window.unminimize();
    }
    Main.activateWindow(actor.meta_window);
    this._startSlide(actor, "show");
  }

  /**
   * Minimizes the window only if the hide request is still current.
   *
   * @param {boolean} [automatic] - Whether the request depends on loss of focus.
   */
  _hideAppWithAnimationBottomUp(automatic = false) {
    const actor = this.actor;
    if (!actor || actor.meta_window.minimized) return;
    this._startSlide(actor, automatic ? "auto-hide" : "hide", () => {
      if (automatic && this._ownsFocus(Shell.Global.get().display.focus_window)) return;
      Main.wm.skipNextEffect(actor);
      actor.meta_window.minimize();
    });
  }

  _fitAppWindowToMainMonitor() {
    if (!this.appWindow) {
      return;
    }
    const monitorDisplayScreenIndex = this.monitorDisplayScreenIndex;
    const area = this.appWindow.get_work_area_for_monitor(
      monitorDisplayScreenIndex
    );

    const verticalSettingsValue = this.windowConfig.verticalSize;
    const horizontalSettingsValue = this.windowConfig.horizontalSize;
    const horizontalAlignmentSettingsValue =
      this.windowConfig.horizontalAlignment;

    const appHeight = Math.round((verticalSettingsValue * area.height) / 100);
    const appWidth = Math.round((horizontalSettingsValue * area.width) / 100);

    const appX =
      area.x +
      Math.round(
        horizontalAlignmentSettingsValue &&
          (area.width - appWidth) / horizontalAlignmentSettingsValue
      );

    this.appWindow.move_to_monitor(monitorDisplayScreenIndex);

    this.appWindow.move_resize_frame(false, appX, area.y, appWidth, appHeight);
  }

  _configureSkipTaskbarProperty() {
    const appWindow = this.appWindow;

    if (!appWindow) {
      return;
    }

    const shouldSkipTaskbar = this.windowConfig.skipTaskbar;

    this._windowStateRestorer.defineSkipTaskbarOverride(appWindow, {
      get() {
        if (appWindow && shouldSkipTaskbar) {
          return true;
        }

        return this.is_skip_taskbar();
      },
      configurable: true,
    });

    this._isTaskbarConfigured = true;
  }

  /**
   * Checks whether focus belongs to the dropdown or one of its transient dialogs.
   *
   * @param {Meta.Window | null} focused - Window with keyboard focus.
   * @returns {boolean} Whether the dropdown still owns focus.
   */
  _ownsFocus(focused) {
    const win = this._appWindow;
    return !!(win && focused && (focused === win || win.is_ancestor_of_transient(focused)));
  }

  /**
   * Hides the app when focus leaves the window and its dialogs.
   *
   * @param {Meta.Display} source - The display object.
   */
  _handleHideOnFocusLoss(source) {
    if (!this.windowConfig.autoHide || !source || !this._appWindow || this._appWindow.minimized) return;
    const focused = source.focus_window;
    if (this._ownsFocus(focused) || is_wlclipboard(focused)) {
      if (this._slide?.kind === "auto-hide") this._cancelSlide();
      return;
    }

    if (this._slide?.kind !== "hide" && this._slide?.kind !== "auto-hide") {
      this._hideAppWithAnimationBottomUp(true);
    }
  }

  _handleAlwaysOnTop() {
    const shouldAlwaysOnTop = this.windowConfig.alwaysOnTop;
    const appWindow = this.appWindow;

    if (!appWindow) {
      return;
    }

    const isAbove = appWindow.is_above();

    if (!shouldAlwaysOnTop && !isAbove) {
      return;
    }

    this._windowStateRestorer.recordBeforeAboveChange(appWindow);

    if (!shouldAlwaysOnTop && isAbove) {
      appWindow.unmake_above();
      this._windowStateRestorer.recordAboveMutation(appWindow);
      return;
    }

    appWindow.make_above();
    this._windowStateRestorer.recordAboveMutation(appWindow);
  }
};
