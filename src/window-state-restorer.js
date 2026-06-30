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

/**
 * Tracks and restores window-level state mutated by one QuakeMode instance.
 */
export class WindowStateRestorer {
  /**
   * Creates a window state restorer.
   *
   * @param {object} [options] - Restorer options.
   * @param {(message: string) => void} [options.warn] - Warning sink.
   */
  constructor(options = {}) {
    this._warn = options.warn ?? (() => {});
    this._window = null;
    this._stickyState = null;
    this._aboveState = null;
    this._skipTaskbarState = null;
  }

  /**
   * Records sticky state before a caller invokes stick().
   *
   * If the runtime lacks a reliable sticky getter, restoration is disabled for
   * stickiness rather than guessing and potentially unstickying a user window.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  recordBeforeStick(window) {
    this._trackWindow(window);

    if (this._stickyState) {
      return;
    }

    const originalSticky = this._readStickyState(window);
    this._stickyState = {
      hasReliableGetter: originalSticky !== null,
      introduced: false,
      originalSticky,
    };
  }

  /**
   * Marks that this instance successfully called stick().
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  recordStickMutation(window) {
    this._trackWindow(window);

    if (
      this._stickyState?.hasReliableGetter &&
      this._stickyState.originalSticky === false
    ) {
      this._stickyState.introduced = true;
    }
  }

  /**
   * Records above state before a caller changes make_above/unmake_above.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  recordBeforeAboveChange(window) {
    this._trackWindow(window);

    if (this._aboveState) {
      return;
    }

    const originalAbove = this._readAboveState(window);
    this._aboveState = {
      hasReliableGetter: originalAbove !== null,
      mutated: false,
      originalAbove,
    };
  }

  /**
   * Marks that this instance successfully changed above state.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  recordAboveMutation(window) {
    this._trackWindow(window);

    if (this._aboveState?.hasReliableGetter) {
      this._aboveState.mutated = true;
    }
  }

  /**
   * Defines the skip_taskbar override while preserving any previous own descriptor.
   *
   * @param {object} window - Meta.Window-like object.
   * @param {PropertyDescriptor} descriptor - Descriptor to install.
   * @returns {void}
   */
  defineSkipTaskbarOverride(window, descriptor) {
    this._trackWindow(window);

    if (!this._skipTaskbarState) {
      const hadOwnDescriptor = Object.prototype.hasOwnProperty.call(
        window,
        "skip_taskbar"
      );
      this._skipTaskbarState = {
        hadOwnDescriptor,
        installed: false,
        previousDescriptor: hadOwnDescriptor
          ? Object.getOwnPropertyDescriptor(window, "skip_taskbar")
          : null,
      };
    }

    Object.defineProperty(window, "skip_taskbar", descriptor);
    this._skipTaskbarState.installed = true;
  }

  /**
   * Restores all tracked window-level mutations without throwing.
   *
   * @param {object | null} [window] - Window to restore; defaults to tracked window.
   * @returns {void}
   */
  restore(window = null) {
    const targetWindow = window ?? this._window;

    if (!targetWindow) {
      return;
    }

    this._restoreSkipTaskbar(targetWindow);
    this._restoreSticky(targetWindow);
    this._restoreAbove(targetWindow);
  }

  /**
   * Clears tracked state after restoration or final teardown.
   *
   * @returns {void}
   */
  clear() {
    this._window = null;
    this._stickyState = null;
    this._aboveState = null;
    this._skipTaskbarState = null;
  }

  /**
   * Tracks the primary window for this restorer.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  _trackWindow(window) {
    if (!this._window) {
      this._window = window;
    }
  }

  /**
   * Restores skip_taskbar descriptor changes.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  _restoreSkipTaskbar(window) {
    if (!this._skipTaskbarState?.installed) {
      return;
    }

    this._safeRestore("restoring skip_taskbar", () => {
      if (this._skipTaskbarState.hadOwnDescriptor) {
        Object.defineProperty(
          window,
          "skip_taskbar",
          this._skipTaskbarState.previousDescriptor
        );
        return;
      }

      delete window.skip_taskbar;
    });
  }

  /**
   * Restores stickiness introduced by this instance.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  _restoreSticky(window) {
    if (!this._stickyState?.introduced) {
      return;
    }

    this._safeRestore("restoring sticky state", () => {
      if (typeof window.unstick === "function") {
        window.unstick();
      }
    });
  }

  /**
   * Restores above state changed by this instance.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {void}
   */
  _restoreAbove(window) {
    if (!this._aboveState?.hasReliableGetter || !this._aboveState.mutated) {
      return;
    }

    this._safeRestore("restoring above state", () => {
      const currentAbove = this._readAboveState(window);

      if (currentAbove === this._aboveState.originalAbove) {
        return;
      }

      if (this._aboveState.originalAbove) {
        window.make_above();
        return;
      }

      window.unmake_above();
    });
  }

  /**
   * Reads sticky state with known Meta.Window-compatible APIs.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {boolean | null} Sticky state, or null when unavailable.
   */
  _readStickyState(window) {
    if (typeof window.is_on_all_workspaces === "function") {
      return Boolean(window.is_on_all_workspaces());
    }

    return null;
  }

  /**
   * Reads above state.
   *
   * @param {object} window - Meta.Window-like object.
   * @returns {boolean | null} Above state, or null when unavailable.
   */
  _readAboveState(window) {
    if (typeof window.is_above === "function") {
      return Boolean(window.is_above());
    }

    return null;
  }

  /**
   * Runs one restore operation without aborting later cleanup.
   *
   * @param {string} description - Restore operation description.
   * @param {Function} callback - Restore callback.
   * @returns {void}
   */
  _safeRestore(description, callback) {
    try {
      callback();
    } catch (error) {
      this._warn(
        `Unable to restore Quake Apps window state while ${description}: ${error}`
      );
    }
  }
}
