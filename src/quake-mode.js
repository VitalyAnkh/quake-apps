import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import Shell from "gi://Shell";
import Meta from "gi://Meta";
import { PACKAGE_VERSION } from "resource:///org/gnome/shell/misc/config.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { buildLaunchCommand } from "./launch-command.js";
import { WindowStateRestorer } from "./window-state-restorer.js";
import { selectNewWindow } from "./window-selection.js";

const SHELL_VERSION = Number.parseInt(PACKAGE_VERSION.split(".")[0]);

const STARTUP_TIMER_IN_SECONDS = 5;

/**
 * How long (seconds) to wait for `stage-views-changed` after the actor is
 * created before giving up and positioning the app anyway (CREATED_ACTOR
 * → RUNNING fallback).
 */
const CREATED_ACTOR_TIMEOUT_IN_SECONDS = 5;

const _DEBUG = false;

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
    CREATED_ACTOR: "CREATED_ACTOR",
    RUNNING: "RUNNING",
    DEAD: "DEAD",
  };

  /**
   * Creates a new QuakeMode instance.
   *
   * @param {Shell.App} app - The application instance.
   * @param {object} profile - Normalized profile configuration.
   * @param {import("./shell-patch-coordinator.js").ShellPatchCoordinator} patchCoordinator - Shared shell patch coordinator.
   */
  constructor(app, profile, patchCoordinator) {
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
    this._actorName = `quake-apps-${profile.id}`;
    this._internalState = QuakeMode.LIFECYCLE.READY;

    this._sourceTimeoutLoopId = null;
    this._stageViewFallbackTimeoutId = null;
    this._launchCancellable = null;
    this._appWindowUnmanagedId = null;
    this._appWindowFocusId = null;
    this._wmMapSignalId = null;
    this._appWindowsChangedId = null;
    this._actorStageViewChangedId = null;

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

    const appWindow = this.appWindow;
    const actor = appWindow
      ? appWindow.get_compositor_private()
      : this._registeredActor;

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
    if (!this._app) {
      _log(`*** QuakeApps@appWindow - There's no application ***`);
      _log(
        `*** QuakeApps@appWindow - Current state ${this._internalState}  ***`
      );
      return null;
    }

    if (!this._appWindow) {
      _log(
        `*** QuakeApps@appWindow - There's no WindowActor, finding one ... ***`
      );
      const ourWindow = this._app.get_windows().find((w) => {
        /**
         * The window actor for this app window.
         *
         * @type {Meta.WindowActor & { ease: Function }}
         */
        const actor = w.get_compositor_private();
        return actor && actor.get_name() === this._actorName && w.is_alive;
      });

      if (!ourWindow) {
        return null;
      }

      this._appWindow = ourWindow;
      this._registerActor(this._appWindow.get_compositor_private());

      if (!this._appWindowUnmanagedId) {
        this._appWindowUnmanagedId = this._appWindow.connect(
          "unmanaged",
          () => {
            _log(
              `*** QuakeApps@Unmanaged Called unmanaged after suspend or lockscreen ***`
            );
            this.destroy();
          }
        );
      }
    }

    return this._appWindow;
  }

  get actor() {
    if (!this.appWindow) {
      _log(`*** QuakeApps@actor - There's no appWindow ***`);
      return null;
    }

    /**
     * The window actor for this app window.
     *
     * @type {Meta.WindowActor & { ease: Function }}
     */
    const actor = this.appWindow.get_compositor_private();

    if (!actor) {
      _log(`*** QuakeApps@actor - There's no actor ***`);
      return null;
    }

    if ("clip_y" in actor) {
      return actor;
    }

    Object.defineProperty(actor, "clip_y", {
      get() {
        return this.clip_rect.origin.y;
      },
      set(y) {
        const rect = this.clip_rect;
        this.set_clip(rect.origin.x, y, rect.size.width, rect.size.height);
      },
    });

    return actor;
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

  /**
   * Returns the best actor candidate for destroy-time cleanup.
   *
   * @returns {object | null} Actor controlled by this instance, when available.
   */
  _getActorForCleanup() {
    let actor = null;

    try {
      actor = this._appWindow ? this._appWindow.get_compositor_private() : null;
    } catch (error) {
      _log(`*** QuakeApps@_getActorForCleanup - ${error} ***`);
    }

    return actor ?? this._registeredActor;
  }

  /**
   * Clears this profile's actor name without aborting destroy.
   *
   * @param {object | null} actor - Actor candidate.
   * @returns {void}
   */
  _clearControlledActorName(actor) {
    if (!actor) {
      return;
    }

    try {
      if (actor.get_name() === this._actorName) {
        actor.set_name("");
      }
    } catch (error) {
      _log(`*** QuakeApps@_clearControlledActorName - ${error} ***`);
    }
  }

  destroy() {
    _log(`*** QuakeApps@destroy - Starting destroy action ***`);
    const actor = this._getActorForCleanup();

    this._clearControlledActorName(actor);
    this._windowStateRestorer.restore(this._appWindow);

    if (this._launchCancellable) {
      this._launchCancellable.cancel();
      this._launchCancellable = null;
    }

    if (this._sourceTimeoutLoopId) {
      GLib.Source.remove(this._sourceTimeoutLoopId);
      this._sourceTimeoutLoopId = null;
    }

    if (this._stageViewFallbackTimeoutId) {
      GLib.Source.remove(this._stageViewFallbackTimeoutId);
      this._stageViewFallbackTimeoutId = null;
    }

    if (actor && this._actorStageViewChangedId) {
      actor.disconnect(this._actorStageViewChangedId);
      this._actorStageViewChangedId = null;
    }

    if (this._appWindowUnmanagedId && this.appWindow) {
      this.appWindow.disconnect(this._appWindowUnmanagedId);
      this._appWindowUnmanagedId = null;
    }

    if (this._appWindowsChangedId && this._app) {
      this._app.disconnect(this._appWindowsChangedId);
      this._appWindowsChangedId = null;
    }

    if (this._appWindowFocusId) {
      Shell.Global.get().display.disconnect(this._appWindowFocusId);
      this._appWindowFocusId = null;
    }

    if (this._wmMapSignalId) {
      Shell.Global.get().window_manager.disconnect(this._wmMapSignalId);
      this._wmMapSignalId = null;
    }

    this._unregisterRegisteredActor();

    this._app = null;
    this._appWindow = null;
    this._windowStateRestorer.clear();
    this._internalState = QuakeMode.LIFECYCLE.DEAD;
    this._isTaskbarConfigured = null;
  }

  /**
   * Toggles the visibility of the app window with animations.
   *
   * @returns {Promise<void>} A promise that resolves when the toggle operation is complete.
   */
  async toggle() {
    if (!this.appWindow) {
      try {
        await this._launchAppWindow();
        this._adjustAppWindowPosition();
      } catch (error) {
        _log(`*** QuakeApps@toggle - Catch error ${error} ***`);
        this.destroy();
        return;
      }
    }

    if (!this._isTaskbarConfigured) {
      this._configureSkipTaskbarProperty();
    }

    if (this.appWindow.has_focus()) {
      return this._hideAppWithAnimationBottomUp();
    }

    this._fitAppWindowToMainMonitor();
    if (this.appWindow.is_hidden()) {
      return this._showAppWithAnimationTopDown();
    }

    Main.activateWindow(this.appWindow);
  }

  /**
   * Launches the app window and sets up event handlers.
   *
   * @returns {Promise<boolean>} A promise that resolves when the app window is ready.
   */
  _launchAppWindow() {
    this._internalState = QuakeMode.LIFECYCLE.STARTING;

    if (!this._app) {
      return Promise.reject(Error("Quake Apps - App is null"));
    }

    const info = this._app.get_app_info();
    _log(
      `*** QuakeApps@_launchAppWindow - launching a new window for app ${info.get_name()}  ***`
    );
    const cancellable = new Gio.Cancellable();
    this._launchCancellable = cancellable;
    const windowsBeforeLaunch = this._app.get_windows();

    const promiseAppWindowInLessThanFiveSeconds = new Promise(
      (resolve, reject) => {
        const shellAppWindowsChangedHandler = () => {
          if (!this._app) {
            return reject(
              Error(
                "Quake Apps - Something destroyed the internal reference of application"
              )
            );
          }

          if (this._internalState !== QuakeMode.LIFECYCLE.STARTING) {
            _log(
              `*** QuakeApps@_launchAppWindow - Not in STARTING state, ignoring windows-changed signal ***`
            );

            if (this._appWindowsChangedId) {
              this._app.disconnect(this._appWindowsChangedId);
              this._appWindowsChangedId = null;
            }
            return;
          }

          const ourWindow = selectNewWindow(
            windowsBeforeLaunch,
            this._app.get_windows()
          );

          if (!ourWindow) {
            return;
          }

          if (this._appWindowsChangedId) {
            this._app.disconnect(this._appWindowsChangedId);
            this._appWindowsChangedId = null;
          }

          if (this._sourceTimeoutLoopId) {
            GLib.Source.remove(this._sourceTimeoutLoopId);
            this._sourceTimeoutLoopId = null;
          }

          /**
           * The window actor for this app window.
           *
           * @type {Meta.WindowActor & { ease: Function }}
           */
          const actor = ourWindow.get_compositor_private();
          actor.set_name(this._actorName);
          this._appWindow = ourWindow;
          this._registerActor(actor);
          this._internalState = QuakeMode.LIFECYCLE.CREATED_ACTOR;

          // Keeps the app out of Overview mode and Alt-Tab window switching
          this._configureSkipTaskbarProperty();

          this._handleAlwaysOnTop();

          this._appWindowUnmanagedId = this.appWindow.connect(
            "unmanaged",
            () => {
              _log(`*** QuakeApps@Unmanaged Called unmanaged ***`);
              this.destroy();
            }
          );

          this._appWindowFocusId = Shell.Global.get().display.connect(
            "notify::focus-window",
            (source) => {
              this._handleHideOnFocusLoss(source);
            }
          );
          resolve(true);
        };

        this._appWindowsChangedId = this._app.connect(
          "windows-changed",
          shellAppWindowsChangedHandler
        );

        const exec = info.get_string("Exec");
        const fullCommand = buildLaunchCommand(exec, this._profile.launchArgs);

        try {
          const [success, argv] = GLib.shell_parse_argv(fullCommand);
          if (success) {
            this._spawn(argv, cancellable).catch((e) => reject(e));
          } else {
            reject(Error(`Failed to parse command line args: ${fullCommand}`));
          }
        } catch (e) {
          reject(e);
        }

        this._sourceTimeoutLoopId = GLib.timeout_add_seconds(
          GLib.PRIORITY_DEFAULT,
          STARTUP_TIMER_IN_SECONDS,
          () => {
            cancellable.cancel();
            reject(
              Error(
                `Quake Apps: Timeout reached after ${STARTUP_TIMER_IN_SECONDS} seconds while trying to open the Quake app`
              )
            );
            return GLib.SOURCE_REMOVE;
          }
        );
      }
    );

    return promiseAppWindowInLessThanFiveSeconds.finally(() => {
      if (this._launchCancellable === cancellable) {
        this._launchCancellable = null;
      }
    });
  }

  /**
   * Adjusts the app window's initial position and handles signal connections related
   * to window mapping and sizing.
   */
  _adjustAppWindowPosition() {
    const appWindow = this.appWindow;

    if (!appWindow || !this.actor) {
      _log(
        `*** QuakeApps@_adjustAppWindowPosition - No appWindow || actor ***`
      );
      return;
    }

    this._windowStateRestorer.recordBeforeStick(appWindow);
    appWindow.stick();
    this._windowStateRestorer.recordStickMutation(appWindow);

    const mapSignalHandler = (
      /** @type {Shell.WM} */ wm,
      /** @type {Meta.WindowActor} */ metaWindowActor
    ) => {
      if (metaWindowActor !== this.actor) {
        _log(
          `*** QuakeApps@mapSignalHandler - ${metaWindowActor.get_name()} is not our actor, skipping. ***`
        );
        return;
      }
      this.actor.opacity = 0;

      // This code should run exclusively during the initial creation of the application
      // to ensure an immediate disconnection, we turn off the signal.
      Shell.Global.get().window_manager.disconnect(this._wmMapSignalId);
      this._wmMapSignalId = null;

      // Since our application has its own "drop-down" showing animation, we must get rid of any other effect
      // that the windows have when they are created.
      wm.emit("kill-window-effects", this.actor);

      /**
       * Helper that performs the CREATED_ACTOR → RUNNING transition exactly
       * once, whether triggered by the `stage-views-changed` signal or the
       * fallback safety timer.  Whichever fires first wins; the other is
       * cancelled/disconnected immediately.
       *
       * @see https://mutter.gnome.org/clutter/signal.Actor.stage-views-changed.html
       */
      const advanceToRunning = () => {
        // Cancel the fallback timer if the signal fires first.
        if (this._stageViewFallbackTimeoutId) {
          GLib.Source.remove(this._stageViewFallbackTimeoutId);
          this._stageViewFallbackTimeoutId = null;
        }

        // Disconnect the signal listener (safe even if already disconnected).
        if (this._actorStageViewChangedId && this.actor) {
          this.actor.disconnect(this._actorStageViewChangedId);
          this._actorStageViewChangedId = null;
        }

        if (this._internalState !== QuakeMode.LIFECYCLE.CREATED_ACTOR) {
          _log(
            `*** QuakeApps@advanceToRunning - Not in CREATED_ACTOR state (${this._internalState}), ignoring. ***`
          );
          return;
        }

        _log(`*** QuakeApps@advanceToRunning - Advancing to RUNNING ***`);
        this._internalState = QuakeMode.LIFECYCLE.RUNNING;
        this._fitAppWindowToMainMonitor();
        this._showAppWithAnimationTopDown();
      };

      this._actorStageViewChangedId = this.actor.connect(
        "stage-views-changed",
        () => {
          _log(
            `*** QuakeApps@_adjustAppWindowPosition - stage-views-changed received, state ${this._internalState} ***`
          );
          advanceToRunning();
        }
      );

      /**
       * Safety net: if `stage-views-changed` never arrives (e.g. the signal
       * is skipped on certain compositors/drivers), force the transition after
       * CREATED_ACTOR_TIMEOUT_IN_SECONDS so the shortcut is never permanently
       * locked out.
       */
      this._stageViewFallbackTimeoutId = GLib.timeout_add_seconds(
        GLib.PRIORITY_DEFAULT,
        CREATED_ACTOR_TIMEOUT_IN_SECONDS,
        () => {
          this._stageViewFallbackTimeoutId = null;
          _log(
            `*** QuakeApps@_adjustAppWindowPosition - stage-views-changed fallback timeout fired (state=${this._internalState}) ***`
          );
          advanceToRunning();
          return GLib.SOURCE_REMOVE;
        }
      );
    };

    this._wmMapSignalId = Shell.Global.get().window_manager.connect(
      "map",
      mapSignalHandler
    );
  }

  _shouldAvoidAnimation() {
    if (!this.actor) {
      return true;
    }

    return false;
  }

  _showAppWithAnimationTopDown() {
    if (this._shouldAvoidAnimation()) {
      return;
    }

    const parent = this.actor.get_parent();

    if (!parent) {
      return;
    }

    parent.set_child_above_sibling(this.actor, null);
    this.actor.translation_y = this.actor.height * -1;

    Main.wm.skipNextEffect(this.actor);
    Main.activateWindow(this.actor.meta_window);

    this.actor.ease({
      mode: Clutter.AnimationMode.EASE_IN_QUAD,
      translation_y: 0,
      opacity: 255,
      duration: this.windowConfig.animationTime,
      onComplete: () => {
        this._isTransitioning = false;
      },
    });
  }

  _hideAppWithAnimationBottomUp() {
    if (this._shouldAvoidAnimation()) {
      return;
    }

    this.actor.ease({
      mode: Clutter.AnimationMode.EASE_OUT_QUAD,
      translation_y: this.actor.height * -1,
      duration: this.windowConfig.animationTime,
      onComplete: () => {
        Main.wm.skipNextEffect(this.actor);
        this.actor.meta_window.minimize();
        this.actor.translation_y = 0;
      },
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
   * Hides the app when it loses focus.
   *
   * @param {Meta.Display} source - The display object.
   */
  _handleHideOnFocusLoss(source) {
    const shouldAutoHide = this.windowConfig.autoHide;

    if (!shouldAutoHide) {
      return;
    }

    if (!source) {
      return;
    }

    if (is_wlclipboard(source.focus_window)) {
      return;
    }

    if (source.focus_window === this.appWindow) {
      return;
    }

    this._hideAppWithAnimationBottomUp();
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

  /**
   * Execute a command asynchronously and check the exit status.
   *
   * If given, @cancellable can be used to stop the process before it finishes.
   *
   * @param {string[]} argv - a list of string arguments
   * @param {Gio.Cancellable} [cancellable] - optional cancellable object
   * @returns {Promise<void>} - The process success
   */
  async _spawn(argv, cancellable = null) {
    let cancelId = 0;
    const proc = new Gio.Subprocess({
      argv,
      flags: Gio.SubprocessFlags.NONE,
    });
    proc.init(cancellable);

    if (cancellable instanceof Gio.Cancellable)
      cancelId = cancellable.connect(() => proc.force_exit());

    try {
      const success = await proc.wait_check_async(null);

      if (!success) {
        const status = proc.get_exit_status();

        throw new Gio.IOErrorEnum({
          code: Gio.IOErrorEnum.FAILED,
          message: `Command '${argv}' failed with exit code ${status}`,
        });
      }
    } finally {
      if (cancelId > 0) cancellable.disconnect(cancelId);
    }
  }
};
