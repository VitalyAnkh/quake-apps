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
import * as Main from "resource:///org/gnome/shell/ui/main.js";

const DEFAULT_CLOSE_ANIMATION_DURATION = 250;

/**
 * Coordinates the shell close-animation patch shared by all Quake actors.
 */
export class ShellPatchCoordinator {
  /**
   * Creates a shell patch coordinator.
   */
  constructor() {
    this._installed = false;
    this._originalShouldAnimateActor = null;
    this._installedShouldAnimateActor = null;
    this._managedActors = new Map();
    this._pendingActors = new WeakSet();
  }

  /**
   * Installs the shared shell close-animation patch once.
   *
   * @returns {void}
   */
  install() {
    if (this._installed) {
      return;
    }

    const originalShouldAnimateActor = Main.wm._shouldAnimateActor;

    this._originalShouldAnimateActor = originalShouldAnimateActor;

    const coordinator = this;

    Main.wm._shouldAnimateActor = function (actor, types) {
      return coordinator._shouldAnimateActor(
        originalShouldAnimateActor,
        this,
        actor,
        types
      );
    };
    this._installedShouldAnimateActor = Main.wm._shouldAnimateActor;
    this._installed = true;
  }

  /**
   * Restores the original shell close-animation function and forgets actors.
   *
   * @returns {void}
   */
  uninstall() {
    if (
      this._installed &&
      Main.wm._shouldAnimateActor === this._installedShouldAnimateActor
    ) {
      Main.wm._shouldAnimateActor = this._originalShouldAnimateActor;
    } else if (this._installed) {
      console.warn(
        "Quake Apps shell patch restore skipped because patch owner changed."
      );
    }

    this._installed = false;
    this._originalShouldAnimateActor = null;
    this._installedShouldAnimateActor = null;
    this._managedActors.clear();
    this._pendingActors = new WeakSet();
  }

  /**
   * Registers an actor for the shared close-animation patch.
   *
   * @param {object|null|undefined} actor - Actor to manage.
   * @param {number} [animationDuration] - Close animation duration in milliseconds.
   * @returns {void}
   */
  registerActor(actor, animationDuration = DEFAULT_CLOSE_ANIMATION_DURATION) {
    if (actor) {
      this._managedActors.set(
        actor,
        this._normalizeAnimationDuration(animationDuration)
      );
    }
  }

  /**
   * Unregisters an actor from the shared close-animation patch.
   *
   * @param {object|null|undefined} actor - Actor to stop managing.
   * @returns {void}
   */
  unregisterActor(actor) {
    if (actor) {
      this._managedActors.delete(actor);
    }
  }

  /**
   * Determines whether the shell should animate an actor.
   *
   * @param {Function|null|undefined} originalShouldAnimateActor - Original shell animation predicate.
   * @param {object} shellWindowManager - Original shell window manager `this` value.
   * @param {object} actor - Candidate window actor.
   * @param {unknown} types - Shell animation type flags.
   * @returns {boolean} Whether the actor should be animated.
   */
  _shouldAnimateActor(
    originalShouldAnimateActor,
    shellWindowManager,
    actor,
    types
  ) {
    // Shell consumes skipNextEffect() here, including coalesced effects.
    const shouldAnimate = this._callOriginalShouldAnimateActor(
      originalShouldAnimateActor,
      shellWindowManager,
      actor,
      types
    );

    if (
      shouldAnimate &&
      this._shouldUseManagedCloseAnimation(actor) &&
      typeof actor.ease === "function"
    ) {
      return this._installManagedCloseAnimation(actor);
    }

    return shouldAnimate;
  }

  /**
   * Checks whether the current shell path should use the managed close animation.
   *
   * @param {object} actor - Candidate window actor.
   * @returns {boolean} Whether to use the custom close animation.
   */
  _shouldUseManagedCloseAnimation(actor) {
    if (!this._managedActors.has(actor)) return false;
    return new Error().stack?.includes("_destroyWindow@") ?? false;
  }

  /**
   * Normalizes profile animation durations for shell close animations.
   *
   * @param {number} animationDuration - Candidate duration in milliseconds.
   * @returns {number} Safe animation duration.
   */
  _normalizeAnimationDuration(animationDuration) {
    if (!Number.isFinite(animationDuration) || animationDuration < 0) {
      return DEFAULT_CLOSE_ANIMATION_DURATION;
    }

    return animationDuration;
  }

  /**
   * Gets the close-animation duration for an actor.
   *
   * @param {object} actor - Registered window actor.
   * @returns {number} Animation duration in milliseconds.
   */
  _getActorAnimationDuration(actor) {
    return this._managedActors.get(actor) ?? DEFAULT_CLOSE_ANIMATION_DURATION;
  }

  /**
   * Delegates to the original shell animation predicate when available.
   *
   * @param {Function|null|undefined} originalShouldAnimateActor - Original shell animation predicate.
   * @param {object} shellWindowManager - Original shell window manager `this` value.
   * @param {object} actor - Candidate window actor.
   * @param {unknown} types - Shell animation type flags.
   * @returns {boolean} Original predicate result, or false if unavailable.
   */
  _callOriginalShouldAnimateActor(
    originalShouldAnimateActor,
    shellWindowManager,
    actor,
    types
  ) {
    if (typeof originalShouldAnimateActor !== "function") {
      return false;
    }

    return originalShouldAnimateActor.call(shellWindowManager, actor, types);
  }

  /**
   * Temporarily replaces actor.ease with the managed close animation.
   *
   * @param {object} actor - Registered window actor.
   * @returns {boolean} True when the custom close animation was installed.
   */
  _installManagedCloseAnimation(actor) {
    if (this._pendingActors.has(actor)) {
      return true;
    }

    const originalEase = actor.ease;
    const pendingActors = this._pendingActors;

    pendingActors.add(actor);

    actor.ease = (params) => {
      actor.ease = originalEase;
      pendingActors.delete(actor);

      return originalEase.call(actor, {
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        translation_y: actor.height * -1,
        duration: this._getActorAnimationDuration(actor),
        // Shell releases its destroying actor even when a transition is cancelled.
        onStopped: params?.onStopped,
        onComplete: params?.onComplete,
      });
    };

    return true;
  }
}
