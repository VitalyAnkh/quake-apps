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
 * created before giving up and positioning the terminal anyway (CREATED_ACTOR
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
 * This module provides a Quake mode for managing a terminal window with animations and specific behavior.
 * It allows showing and hiding a terminal window with animation effects.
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
   * @param {Shell.App} terminal - The terminal application instance.
   * @param {object} profile - Normalized profile configuration.
   * @param {import("./shell-patch-coordinator.js").ShellPatchCoordinator} patchCoordinator - Shared shell patch coordinator.
   */
  constructor(terminal, profile, patchCoordinator) {
    _log(
      `*** QuakeTerminal@constructor - IsWayland = ${SHELL_VERSION >= 50 || Meta.is_wayland_compositor()} ***`
    );
    _log(
      `*** QuakeTerminal@constructor - Terminal App = ${terminal.get_name()} ***`
    );

    /**
     *@type {Shell.App}
     */
    this._terminal = terminal;
    this._profile = profile;
    this._patchCoordinator = patchCoordinator;
    this._windowStateRestorer = new WindowStateRestorer({
      warn: (message) => _log(message),
    });
    this._actorName = `quake-terminal-${profile.id}`;
    this._internalState = QuakeMode.LIFECYCLE.READY;

    this._sourceTimeoutLoopId = null;
    this._stageViewFallbackTimeoutId = null;
    this._launchCancellable = null;
    this._terminalWindowUnmanagedId = null;
    this._terminalWindowFocusId = null;
    this._wmMapSignalId = null;
    this._terminalChangedId = null;
    this._actorStageViewChangedId = null;

    /**
     *@type {Meta.Window}
     */
    this._terminalWindow = null;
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

    const terminalWindow = this.terminalWindow;
    const actor = terminalWindow
      ? terminalWindow.get_compositor_private()
      : this._registeredActor;

    if (actor) {
      this._registerActor(actor);
    }

    if (!terminalWindow) {
      return;
    }

    this._fitTerminalToMainMonitor();
    this._handleAlwaysOnTop();
    this._configureSkipTaskbarProperty();
  }

  get windowConfig() {
    return this._profile.window;
  }

  get terminalWindow() {
    if (!this._terminal) {
      _log(
        `*** QuakeTerminal@terminalWindow - There's no terminal application ***`
      );
      _log(
        `*** QuakeTerminal@terminalWindow - Current state ${this._internalState}  ***`
      );
      return null;
    }

    if (!this._terminalWindow) {
      _log(
        `*** QuakeTerminal@terminalWindow - There's no WindowActor, finding one ... ***`
      );
      const ourWindow = this._terminal.get_windows().find((w) => {
        /**
         * The window actor for this terminal window.
         *
         * @type {Meta.WindowActor & { ease: Function }}
         */
        const actor = w.get_compositor_private();
        return actor && actor.get_name() === this._actorName && w.is_alive;
      });

      if (!ourWindow) {
        return null;
      }

      this._terminalWindow = ourWindow;
      this._registerActor(this._terminalWindow.get_compositor_private());

      if (!this._terminalWindowUnmanagedId) {
        this._terminalWindowUnmanagedId = this._terminalWindow.connect(
          "unmanaged",
          () => {
            _log(
              `*** QuakeTerminal@Unmanaged Called unmanaged after suspend or lockscreen ***`
            );
            this.destroy();
          }
        );
      }
    }

    return this._terminalWindow;
  }

  get actor() {
    if (!this.terminalWindow) {
      _log(`*** QuakeTerminal@actor - There's no terminalWindow ***`);
      return null;
    }

    /**
     * The window actor for this terminal window.
     *
     * @type {Meta.WindowActor & { ease: Function }}
     */
    const actor = this.terminalWindow.get_compositor_private();

    if (!actor) {
      _log(`*** QuakeTerminal@actor - There's no actor ***`);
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
      actor = this._terminalWindow
        ? this._terminalWindow.get_compositor_private()
        : null;
    } catch (error) {
      _log(`*** QuakeTerminal@_getActorForCleanup - ${error} ***`);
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
      _log(`*** QuakeTerminal@_clearControlledActorName - ${error} ***`);
    }
  }

  destroy() {
    _log(`*** QuakeTerminal@destroy - Starting destroy action ***`);
    const actor = this._getActorForCleanup();

    this._clearControlledActorName(actor);
    this._windowStateRestorer.restore(this._terminalWindow);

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

    if (this._terminalWindowUnmanagedId && this.terminalWindow) {
      this.terminalWindow.disconnect(this._terminalWindowUnmanagedId);
      this._terminalWindowUnmanagedId = null;
    }

    if (this._terminalChangedId && this._terminal) {
      this._terminal.disconnect(this._terminalChangedId);
      this._terminalChangedId = null;
    }

    if (this._terminalWindowFocusId) {
      Shell.Global.get().display.disconnect(this._terminalWindowFocusId);
      this._terminalWindowFocusId = null;
    }

    if (this._wmMapSignalId) {
      Shell.Global.get().window_manager.disconnect(this._wmMapSignalId);
      this._wmMapSignalId = null;
    }

    this._unregisterRegisteredActor();

    this._terminal = null;
    this._terminalWindow = null;
    this._windowStateRestorer.clear();
    this._internalState = QuakeMode.LIFECYCLE.DEAD;
    this._isTaskbarConfigured = null;
  }

  /**
   * Toggles the visibility of the terminal window with animations.
   *
   * @returns {Promise<void>} A promise that resolves when the toggle operation is complete.
   */
  async toggle() {
    if (!this.terminalWindow) {
      try {
        await this._launchTerminalWindow();
        this._adjustTerminalWindowPosition();
      } catch (error) {
        _log(`*** QuakeTerminal@toggle - Catch error ${error} ***`);
        this.destroy();
        return;
      }
    }

    if (!this._isTaskbarConfigured) {
      this._configureSkipTaskbarProperty();
    }

    if (this.terminalWindow.has_focus()) {
      return this._hideTerminalWithAnimationBottomUp();
    }

    this._fitTerminalToMainMonitor();
    if (this.terminalWindow.is_hidden()) {
      return this._showTerminalWithAnimationTopDown();
    }

    Main.activateWindow(this.terminalWindow);
  }

  /**
   * Launches the terminal window and sets up event handlers.
   *
   * @returns {Promise<boolean>} A promise that resolves when the terminal window is ready.
   */
  _launchTerminalWindow() {
    this._internalState = QuakeMode.LIFECYCLE.STARTING;

    if (!this._terminal) {
      return Promise.reject(Error("Quake-Terminal - Terminal App is null"));
    }

    const info = this._terminal.get_app_info();
    _log(
      `*** QuakeTerminal@_launchTerminalWindow - launching a new window for terminal ${info.get_name()}  ***`
    );
    const cancellable = new Gio.Cancellable();
    this._launchCancellable = cancellable;
    const windowsBeforeLaunch = this._terminal.get_windows();

    const promiseTerminalWindowInLessThanFiveSeconds = new Promise(
      (resolve, reject) => {
        const shellAppWindowsChangedHandler = () => {
          if (!this._terminal) {
            return reject(
              Error(
                "Quake-Terminal - Something destroyed the internal reference of terminal app"
              )
            );
          }

          if (this._internalState !== QuakeMode.LIFECYCLE.STARTING) {
            _log(
              `*** QuakeTerminal@_launchTerminalWindow - Not in STARTING state, ignoring windows-changed signal ***`
            );

            if (this._terminalChangedId) {
              this._terminal.disconnect(this._terminalChangedId);
              this._terminalChangedId = null;
            }
            return;
          }

          const ourWindow = selectNewWindow(
            windowsBeforeLaunch,
            this._terminal.get_windows()
          );

          if (!ourWindow) {
            return;
          }

          if (this._terminalChangedId) {
            this._terminal.disconnect(this._terminalChangedId);
            this._terminalChangedId = null;
          }

          if (this._sourceTimeoutLoopId) {
            GLib.Source.remove(this._sourceTimeoutLoopId);
            this._sourceTimeoutLoopId = null;
          }

          /**
           * The window actor for this terminal window.
           *
           * @type {Meta.WindowActor & { ease: Function }}
           */
          const actor = ourWindow.get_compositor_private();
          actor.set_name(this._actorName);
          this._terminalWindow = ourWindow;
          this._registerActor(actor);
          this._internalState = QuakeMode.LIFECYCLE.CREATED_ACTOR;

          // Keeps the Terminal out of Overview mode and Alt-Tab window switching
          this._configureSkipTaskbarProperty();

          this._handleAlwaysOnTop();

          this._terminalWindowUnmanagedId = this.terminalWindow.connect(
            "unmanaged",
            () => {
              _log(`*** QuakeTerminal@Unmanaged Called unmanaged ***`);
              this.destroy();
            }
          );

          this._terminalWindowFocusId = Shell.Global.get().display.connect(
            "notify::focus-window",
            (source) => {
              this._handleHideOnFocusLoss(source);
            }
          );
          resolve(true);
        };

        this._terminalChangedId = this._terminal.connect(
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
                `Quake-Terminal: Timeout reached after ${STARTUP_TIMER_IN_SECONDS} seconds while trying to open the Quake terminal`
              )
            );
            return GLib.SOURCE_REMOVE;
          }
        );
      }
    );

    return promiseTerminalWindowInLessThanFiveSeconds.finally(() => {
      if (this._launchCancellable === cancellable) {
        this._launchCancellable = null;
      }
    });
  }

  /**
   * Adjusts the terminal window's initial position and handles signal connections related
   * to window mapping and sizing.
   */
  _adjustTerminalWindowPosition() {
    const terminalWindow = this.terminalWindow;

    if (!terminalWindow || !this.actor) {
      _log(
        `*** QuakeTerminal@_adjustTerminalWindowPosition - No terminalWindow || actor ***`
      );
      return;
    }

    this._windowStateRestorer.recordBeforeStick(terminalWindow);
    terminalWindow.stick();
    this._windowStateRestorer.recordStickMutation(terminalWindow);

    const mapSignalHandler = (
      /** @type {Shell.WM} */ wm,
      /** @type {Meta.WindowActor} */ metaWindowActor
    ) => {
      if (metaWindowActor !== this.actor) {
        _log(
          `*** QuakeTerminal@mapSignalHandler - ${metaWindowActor.get_name()} is not our actor, skipping. ***`
        );
        return;
      }
      this.actor.opacity = 0;

      // This code should run exclusively during the initial creation of the terminal application
      // to ensure an immediate disconnection, we turn off the signal.
      Shell.Global.get().window_manager.disconnect(this._wmMapSignalId);
      this._wmMapSignalId = null;

      // Since our terminal application has his own "drop-down" showing animation, we must get rid of any other effect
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
            `*** QuakeTerminal@advanceToRunning - Not in CREATED_ACTOR state (${this._internalState}), ignoring. ***`
          );
          return;
        }

        _log(`*** QuakeTerminal@advanceToRunning - Advancing to RUNNING ***`);
        this._internalState = QuakeMode.LIFECYCLE.RUNNING;
        this._fitTerminalToMainMonitor();
        this._showTerminalWithAnimationTopDown();
      };

      this._actorStageViewChangedId = this.actor.connect(
        "stage-views-changed",
        () => {
          _log(
            `*** QuakeTerminal@_adjustTerminalWindowPosition - stage-views-changed received, state ${this._internalState} ***`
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
            `*** QuakeTerminal@_adjustTerminalWindowPosition - stage-views-changed fallback timeout fired (state=${this._internalState}) ***`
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

  _showTerminalWithAnimationTopDown() {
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

  _hideTerminalWithAnimationBottomUp() {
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

  _fitTerminalToMainMonitor() {
    if (!this.terminalWindow) {
      return;
    }
    const monitorDisplayScreenIndex = this.monitorDisplayScreenIndex;
    const area = this.terminalWindow.get_work_area_for_monitor(
      monitorDisplayScreenIndex
    );

    const verticalSettingsValue = this.windowConfig.verticalSize;
    const horizontalSettingsValue = this.windowConfig.horizontalSize;
    const horizontalAlignmentSettingsValue =
      this.windowConfig.horizontalAlignment;

    const terminalHeight = Math.round(
      (verticalSettingsValue * area.height) / 100
    );
    const terminalWidth = Math.round(
      (horizontalSettingsValue * area.width) / 100
    );

    const terminalX =
      area.x +
      Math.round(
        horizontalAlignmentSettingsValue &&
          (area.width - terminalWidth) / horizontalAlignmentSettingsValue
      );

    this.terminalWindow.move_to_monitor(monitorDisplayScreenIndex);

    this.terminalWindow.move_resize_frame(
      false,
      terminalX,
      area.y,
      terminalWidth,
      terminalHeight
    );
  }

  _configureSkipTaskbarProperty() {
    const terminalWindow = this.terminalWindow;

    if (!terminalWindow) {
      return;
    }

    const shouldSkipTaskbar = this.windowConfig.skipTaskbar;

    this._windowStateRestorer.defineSkipTaskbarOverride(terminalWindow, {
      get() {
        if (terminalWindow && shouldSkipTaskbar) {
          return true;
        }

        return this.is_skip_taskbar();
      },
      configurable: true,
    });

    this._isTaskbarConfigured = true;
  }

  /**
   * Hides the terminal when it loses focus.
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

    if (source.focus_window === this.terminalWindow) {
      return;
    }

    this._hideTerminalWithAnimationBottomUp();
  }

  _handleAlwaysOnTop() {
    const shouldAlwaysOnTop = this.windowConfig.alwaysOnTop;
    const terminalWindow = this.terminalWindow;

    if (!terminalWindow) {
      return;
    }

    const isAbove = terminalWindow.is_above();

    if (!shouldAlwaysOnTop && !isAbove) {
      return;
    }

    this._windowStateRestorer.recordBeforeAboveChange(terminalWindow);

    if (!shouldAlwaysOnTop && isAbove) {
      terminalWindow.unmake_above();
      this._windowStateRestorer.recordAboveMutation(terminalWindow);
      return;
    }

    terminalWindow.make_above();
    this._windowStateRestorer.recordAboveMutation(terminalWindow);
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
