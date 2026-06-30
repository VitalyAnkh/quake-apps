/*
 * Quake Terminal for GNOME Shell 45+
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

import { MAX_PROFILE_COUNT } from "./profile-store.js";

const LEGACY_TERMINAL_SHORTCUT_BINDING_NAME = "terminal-shortcut";

/**
 * @typedef {object} ProfileBindingControllerOptions
 * @property {{ set_strv: (name: string, value: string[]) => void }} settings - GSettings-like storage.
 * @property {{ addKeybinding: Function, removeKeybinding: Function }} windowManager - Shell window-manager facade.
 * @property {unknown} bindingFlags - Keybinding flags passed to addKeybinding.
 * @property {unknown} actionModes - Action modes passed to addKeybinding.
 * @property {unknown} failureAction - Failure action returned by addKeybinding.
 * @property {Map<string, string>} registeredBindingNames - Registered binding names keyed by profile id.
 * @property {Map<string, { bindingName: string, token: symbol }>} [bindingActivationTokens] - Active binding callback tokens keyed by profile id.
 * @property {Set<string>} [pendingRemovalProfileIds] - Profile ids whose shell binding removal must be retried.
 * @property {Set<string>} [pendingRemovalBindingNames] - Binding names whose shell binding removal must be retried.
 * @property {(message: string) => void} [warn] - Warning sink.
 * @property {(message: string) => void} [notify] - User notification sink.
 */

/**
 * Controls profile shortcut mirrors and keybinding registration bookkeeping.
 */
export class ProfileBindingController {
  /**
   * Creates a profile binding controller.
   *
   * @param {ProfileBindingControllerOptions} options - Controller dependencies.
   */
  constructor(options) {
    this._settings = options.settings;
    this._windowManager = options.windowManager;
    this._bindingFlags = options.bindingFlags;
    this._actionModes = options.actionModes;
    this._failureAction = options.failureAction;
    this._registeredBindingNames = options.registeredBindingNames;
    this._bindingActivationTokens =
      options.bindingActivationTokens ?? new Map();
    this._pendingRemovalProfileIds =
      options.pendingRemovalProfileIds ?? new Set();
    this._pendingRemovalBindingNames =
      options.pendingRemovalBindingNames ??
      this._derivePendingRemovalBindingNames();
    this._warn = options.warn ?? (() => {});
    this._notify = options.notify ?? (() => {});
  }

  /**
   * Adds register actions for runtime profiles without an accepted binding.
   *
   * @param {object[]} actions - Diff actions.
   * @param {object[]} profiles - Runtime-valid profiles in slot order.
   * @returns {object[]} Actions with missing registration retries appended.
   */
  includeMissingRegistrationActions(actions, profiles) {
    const nextActions = actions.map((action) =>
      this._shouldRetryRebindAsRegister(action)
        ? { ...action, type: "register" }
        : action
    );
    const scheduledRegistrationIds = new Set(
      nextActions
        .filter((action) => ["register", "rebind"].includes(action.type))
        .map((action) => action.profileId)
    );
    const scheduledUnregistrationIds = new Set(
      nextActions
        .filter((action) => action.type === "unregister")
        .map((action) => action.profileId)
    );
    const nextProfileIds = new Set(profiles.map((profile) => profile.id));

    for (const profileId of this._pendingRemovalProfileIds) {
      if (nextProfileIds.has(profileId)) {
        if (!scheduledRegistrationIds.has(profileId)) {
          nextActions.push({
            type: "rebind",
            profileId,
          });
          scheduledRegistrationIds.add(profileId);
        }
        continue;
      }

      if (!scheduledUnregistrationIds.has(profileId)) {
        nextActions.push({
          type: "unregister",
          profileId,
        });
        scheduledUnregistrationIds.add(profileId);
      }
    }

    for (const profile of profiles) {
      if (
        this._registeredBindingNames.has(profile.id) ||
        scheduledRegistrationIds.has(profile.id)
      ) {
        continue;
      }

      nextActions.push({
        type: "register",
        profileId: profile.id,
      });
      scheduledRegistrationIds.add(profile.id);
    }

    return nextActions;
  }

  /**
   * Registers a profile shortcut in the given slot.
   *
   * @param {object} profile - Runtime-valid profile.
   * @param {number} slot - Profile shortcut slot.
   * @param {Function} handlerOrFactory - Keybinding activation handler or activation-aware handler factory.
   * @returns {boolean} Whether registration was accepted by the shell.
   */
  registerProfile(profile, slot, handlerOrFactory) {
    const bindingName = this.bindingNameForSlot(slot);

    if (this._pendingRemovalBindingNames.has(bindingName)) {
      if (this._safeRemoveBinding(bindingName)) {
        this._pendingRemovalBindingNames.delete(bindingName);
      } else {
        this._warn(
          `Skipping Quake Terminal shortcut registration for profile ${profile.id}: binding ${bindingName} is pending removal`
        );
        return false;
      }
    }

    if (this._pendingRemovalProfileIds.has(profile.id)) {
      this._warn(
        `Skipping Quake Terminal shortcut registration for profile ${profile.id}: old binding is pending removal`
      );
      return false;
    }

    if (this._hasPendingRemovalProfileForBinding(bindingName)) {
      this._warn(
        `Skipping Quake Terminal shortcut registration for profile ${profile.id}: binding ${bindingName} still belongs to a profile pending removal`
      );
      return false;
    }

    if (!this._safeSetShortcutSlot(bindingName, profile)) {
      return false;
    }

    const activation = {
      profileId: profile.id,
      bindingName,
      token: Symbol(`quake-terminal-binding:${profile.id}:${bindingName}`),
    };
    const handler = this._createActivationHandler(
      handlerOrFactory,
      activation
    );
    let bindingAction = this._failureAction;

    try {
      bindingAction = this._windowManager.addKeybinding(
        bindingName,
        this._settings,
        this._bindingFlags,
        this._actionModes,
        handler
      );
    } catch (error) {
      this._handleRegistrationFailure(
        bindingName,
        profile,
        `Unable to register Quake Terminal shortcut for profile ${profile.id}: ${error}`
      );
      return false;
    }

    if (this._isBindingActionFailure(bindingAction)) {
      this._handleRegistrationFailure(
        bindingName,
        profile,
        `Unable to register Quake Terminal shortcut for profile ${profile.id}: addKeybinding returned ${bindingAction}`
      );
      return false;
    }

    this._registeredBindingNames.set(profile.id, bindingName);
    this._bindingActivationTokens.set(profile.id, {
      bindingName,
      token: activation.token,
    });
    return true;
  }

  /**
   * Unregisters a profile shortcut by profile id.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {boolean} Whether a binding was removed.
   */
  unregisterProfile(profileId) {
    const bindingName = this._registeredBindingNames.get(profileId);
    let removed = true;

    this._bindingActivationTokens.delete(profileId);

    if (!bindingName) {
      return false;
    }

    try {
      this._windowManager.removeKeybinding(bindingName);
    } catch (error) {
      removed = false;
      this._pendingRemovalProfileIds.add(profileId);
      this._pendingRemovalBindingNames.add(bindingName);
      this._warn(
        `Unable to remove Quake Terminal shortcut for profile ${profileId}: ${error}`
      );
    } finally {
      this._safeClearSlot(bindingName);
    }

    if (removed) {
      this._registeredBindingNames.delete(profileId);
      this._pendingRemovalProfileIds.delete(profileId);
      this._pendingRemovalBindingNames.delete(bindingName);
    }

    return removed;
  }

  /**
   * Checks whether a keybinding callback still belongs to an accepted binding.
   *
   * @param {string} profileId - Runtime profile id captured by the callback.
   * @param {string} bindingName - Binding name captured by the callback.
   * @param {symbol} token - Activation token captured by the callback.
   * @returns {boolean} Whether the callback may activate the profile.
   */
  isBindingActive(profileId, bindingName, token) {
    const activeBinding = this._bindingActivationTokens.get(profileId);

    return Boolean(
      activeBinding &&
        activeBinding.bindingName === bindingName &&
        activeBinding.token === token &&
        this._registeredBindingNames.get(profileId) === bindingName &&
        !this._pendingRemovalProfileIds.has(profileId) &&
        !this._pendingRemovalBindingNames.has(bindingName)
    );
  }

  /**
   * Clears profile shortcut slots that are not currently registered.
   *
   * @returns {void}
   */
  sweepProfileShortcutSlots() {
    const activeBindingNames = new Set(
      [...this._registeredBindingNames]
        .filter(
          ([profileId, bindingName]) =>
            !this._pendingRemovalProfileIds.has(profileId) &&
            !this._pendingRemovalBindingNames.has(bindingName)
        )
        .map(([, bindingName]) => bindingName)
    );

    for (const bindingName of this._allProfileShortcutBindingNames()) {
      if (!activeBindingNames.has(bindingName)) {
        this._safeClearSlot(bindingName);
      }
    }
  }

  /**
   * Clears every derived profile shortcut slot.
   *
   * @returns {void}
   */
  clearProfileShortcutSlots() {
    for (const bindingName of this._allProfileShortcutBindingNames()) {
      this._safeClearSlot(bindingName);
    }
  }

  /**
   * Removes the legacy single-terminal shortcut binding without reviving it.
   *
   * @returns {boolean} Whether removal completed without throwing.
   */
  removeLegacyTerminalShortcut() {
    return this._safeRemoveBinding(LEGACY_TERMINAL_SHORTCUT_BINDING_NAME);
  }

  /**
   * Removes and clears every derived profile shortcut binding.
   *
   * This is intended for extension enable before the current runtime registers
   * new bindings, so stale Shell handlers from earlier failed cleanup attempts
   * do not block fresh registration.
   *
   * @returns {void}
   */
  resetProfileShortcutBindings() {
    this.removeLegacyTerminalShortcut();

    for (const bindingName of this._allProfileShortcutBindingNames()) {
      if (this._safeRemoveBinding(bindingName)) {
        this._pendingRemovalBindingNames.delete(bindingName);
      } else {
        this._pendingRemovalBindingNames.add(bindingName);
      }

      this._safeClearSlot(bindingName);
    }
  }

  /**
   * Returns a profile shortcut binding name for a slot.
   *
   * @param {number} slot - Profile shortcut slot.
   * @returns {string} GSettings keybinding slot name.
   */
  bindingNameForSlot(slot) {
    return `profile-shortcut-${slot}`;
  }

  /**
   * Returns all derived profile shortcut binding names.
   *
   * @returns {string[]} Profile shortcut binding names.
   */
  _allProfileShortcutBindingNames() {
    return Array.from({ length: MAX_PROFILE_COUNT }, (unusedValue, slot) =>
      this.bindingNameForSlot(slot)
    );
  }

  /**
   * Checks whether a rebind action should be retried as a fresh register.
   *
   * @param {object} action - Diff action.
   * @returns {boolean} Whether rebind has no old binding to remove.
   */
  _shouldRetryRebindAsRegister(action) {
    return (
      action.type === "rebind" &&
      !this._registeredBindingNames.has(action.profileId) &&
      !this._pendingRemovalProfileIds.has(action.profileId)
    );
  }

  /**
   * Derives binding names for caller-provided pending profile ids.
   *
   * @returns {Set<string>} Binding names pending shell removal.
   */
  _derivePendingRemovalBindingNames() {
    return new Set(
      [...this._pendingRemovalProfileIds]
        .map((profileId) => this._registeredBindingNames.get(profileId))
        .filter((bindingName) => bindingName)
    );
  }

  /**
   * Checks whether a binding still belongs to a profile pending removal.
   *
   * @param {string} bindingName - Shell keybinding name.
   * @returns {boolean} Whether profile removal retry bookkeeping still owns it.
   */
  _hasPendingRemovalProfileForBinding(bindingName) {
    for (const profileId of this._pendingRemovalProfileIds) {
      if (this._registeredBindingNames.get(profileId) === bindingName) {
        return true;
      }
    }

    return false;
  }

  /**
   * Builds the Shell callback for a binding activation.
   *
   * @param {Function} handlerOrFactory - Callback or activation-aware factory.
   * @param {{ profileId: string, bindingName: string, token: symbol }} activation - Binding activation identity.
   * @returns {Function} Shell keybinding callback.
   */
  _createActivationHandler(handlerOrFactory, activation) {
    if (handlerOrFactory.length > 0) {
      const handler = handlerOrFactory(activation);

      if (typeof handler === "function") {
        return handler;
      }
    }

    return handlerOrFactory;
  }

  /**
   * Handles a failed keybinding registration attempt.
   *
   * @param {string} bindingName - Binding name whose slot should be cleared.
   * @param {object} profile - Profile whose binding failed.
   * @param {string} warning - Warning message.
   * @returns {void}
   */
  _handleRegistrationFailure(bindingName, profile, warning) {
    this._safeClearSlot(bindingName);
    this._warn(warning);
    this._notify(`Unable to register shortcut for ${profile.appId}.`);
  }

  /**
   * Checks whether a keybinding action means registration failed.
   *
   * @param {unknown} bindingAction - Action returned by addKeybinding.
   * @returns {boolean} Whether keybinding registration failed.
   */
  _isBindingActionFailure(bindingAction) {
    return bindingAction === this._failureAction || bindingAction === 0;
  }

  /**
   * Sets one profile shortcut slot before shell registration.
   *
   * @param {string} bindingName - GSettings keybinding slot name.
   * @param {object} profile - Profile whose shortcut should be mirrored.
   * @returns {boolean} Whether the shortcut mirror was written.
   */
  _safeSetShortcutSlot(bindingName, profile) {
    try {
      this._settings.set_strv(bindingName, [profile.shortcut]);
      return true;
    } catch (error) {
      this._warn(
        `Unable to set Quake Terminal shortcut slot ${bindingName} for profile ${profile.id}: ${error}`
      );
      this._notify(`Unable to register shortcut for ${profile.appId}.`);
      return false;
    }
  }

  /**
   * Clears one profile shortcut slot without aborting the caller.
   *
   * @param {string} bindingName - GSettings keybinding slot name.
   * @returns {boolean} Whether the slot was cleared.
   */
  _safeClearSlot(bindingName) {
    try {
      this._settings.set_strv(bindingName, []);
      return true;
    } catch (error) {
      this._warn(
        `Unable to clear Quake Terminal shortcut slot ${bindingName}: ${error}`
      );
      return false;
    }
  }

  /**
   * Removes one shell keybinding without aborting the caller.
   *
   * @param {string} bindingName - Shell keybinding name.
   * @returns {boolean} Whether removal completed without throwing.
   */
  _safeRemoveBinding(bindingName) {
    try {
      this._windowManager.removeKeybinding(bindingName);
      return true;
    } catch (error) {
      this._warn(
        `Unable to remove Quake Terminal shortcut binding ${bindingName}: ${error}`
      );
      return false;
    }
  }
}
