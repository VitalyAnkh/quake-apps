/*
 * Quake Terminal for GNOME Shell 45+
 * Copyright 2025 Diego Dario
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * If this extension breaks your desktop you get to keep all of the pieces...
 */

import Meta from "gi://Meta";
import Shell from "gi://Shell";
import {
  Extension,
  gettext as _,
} from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { diffProfiles } from "./profile-diff.js";
import { loadProfiles } from "./profile-store.js";
import {
  getValidRuntimeProfiles,
  validateProfiles,
} from "./profile-validation.js";
import { QuakeMode } from "./quake-mode.js";
import { ShellPatchCoordinator } from "./shell-patch-coordinator.js";

const PROFILE_ACTION_MODES =
  Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP;

export default class QuakeTerminalExtension extends Extension {
  enable() {
    this._settings = this.getSettings();
    this._appSystem = Shell.AppSystem.get_default();
    this._profiles = [];
    this._profilesById = new Map();
    this._quakeModesByProfileId = new Map();
    this._registeredBindingNames = new Map();
    this._profileSlots = new Map();
    this._profilesChangedId = null;
    this._patchCoordinator = new ShellPatchCoordinator();
    this._patchCoordinator.install();

    this._profilesChangedId = this._settings.connect("changed::profiles", () =>
      this._reloadProfiles()
    );
    this._reloadProfiles();
  }

  disable() {
    if (this._registeredBindingNames) {
      for (const profileId of [...this._registeredBindingNames.keys()]) {
        this._unregisterProfile(profileId);
      }
    }

    if (this._quakeModesByProfileId) {
      for (const quakeMode of this._quakeModesByProfileId.values()) {
        quakeMode.destroy();
      }
      this._quakeModesByProfileId.clear();
    }

    if (this._settings && this._profilesChangedId) {
      this._settings.disconnect(this._profilesChangedId);
    }

    if (this._patchCoordinator) {
      this._patchCoordinator.uninstall();
    }

    this._settings = null;
    this._appSystem = null;
    this._profiles = [];
    this._profilesById = null;
    this._quakeModesByProfileId = null;
    this._registeredBindingNames = null;
    this._profileSlots = null;
    this._profilesChangedId = null;
    this._patchCoordinator = null;
  }

  /**
   * Loads normalized profiles from GSettings storage.
   *
   * @returns {object[]} Normalized profile candidates.
   */
  _loadProfilesFromSettings() {
    return loadProfiles(this._settings.get_string("profiles"), {
      warn: (message) => console.warn(message),
    });
  }

  /**
   * Reloads profile settings and applies runtime orchestration actions.
   *
   * @returns {void}
   */
  _reloadProfiles() {
    const loadedProfiles = this._loadProfilesFromSettings();
    const validationResult = validateProfiles(loadedProfiles);

    if (!validationResult.valid) {
      for (const error of validationResult.errors) {
        console.warn(`Invalid Quake Terminal profile: ${JSON.stringify(error)}`);
      }
    }

    const nextProfiles = getValidRuntimeProfiles(loadedProfiles);
    const actions = this._includeMissingRegistrationActions(
      diffProfiles(this._profiles, nextProfiles),
      nextProfiles
    );

    this._rebuildProfileMaps(nextProfiles);

    for (const action of actions) {
      this._applyProfileAction(action);
    }
  }

  /**
   * Rebuilds profile lookup maps and keybinding slots.
   *
   * @param {object[]} profiles - Runtime-valid profiles in slot order.
   * @returns {void}
   */
  _rebuildProfileMaps(profiles) {
    this._profiles = profiles;
    this._profilesById = new Map(
      profiles.map((profile) => [profile.id, profile])
    );
    this._profileSlots = new Map(
      profiles.map((profile, slot) => [profile.id, slot])
    );
  }

  /**
   * Adds register actions for runtime profiles that are not currently bound.
   *
   * @param {import("./profile-diff.js").ProfileDiffAction[]} actions - Diff actions.
   * @param {object[]} profiles - Runtime-valid profiles in slot order.
   * @returns {import("./profile-diff.js").ProfileDiffAction[]} Actions with retry registrations.
   */
  _includeMissingRegistrationActions(actions, profiles) {
    const scheduledRegistrationIds = new Set(
      actions
        .filter((action) =>
          ["register", "rebind"].includes(action.type)
        )
        .map((action) => action.profileId)
    );
    const nextActions = [...actions];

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
   * Returns the GSettings keybinding name for a profile slot.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {string} Keybinding slot name.
   */
  _bindingNameForProfile(profileId) {
    const slot = this._profileSlots.get(profileId);

    return `profile-shortcut-${slot}`;
  }

  /**
   * Registers a profile keybinding from the current runtime slot map.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {void}
   */
  _registerProfile(profileId) {
    const profile = this._profilesById.get(profileId);

    if (!profile) {
      return;
    }

    const bindingName = this._bindingNameForProfile(profileId);

    this._settings.set_strv(bindingName, [profile.shortcut]);

    let bindingAction = Meta.KeyBindingAction.NONE;

    try {
      bindingAction = Main.wm.addKeybinding(
        bindingName,
        this._settings,
        Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
        PROFILE_ACTION_MODES,
        () =>
          this._handleProfileHotkey(profileId).catch((reason) =>
            console.log(reason)
          )
      );
    } catch (error) {
      this._settings.set_strv(bindingName, []);
      console.warn(
        `Unable to register Quake Terminal shortcut for profile ${profileId}: ${error}`
      );
      Main.notify(_(`Unable to register shortcut for ${profile.appId}.`));
      return;
    }

    if (this._isBindingActionFailure(bindingAction)) {
      this._settings.set_strv(bindingName, []);
      console.warn(
        `Unable to register Quake Terminal shortcut for profile ${profileId}: addKeybinding returned ${bindingAction}`
      );
      Main.notify(_(`Unable to register shortcut for ${profile.appId}.`));
      return;
    }

    this._registeredBindingNames.set(profileId, bindingName);
  }

  /**
   * Checks whether a keybinding action means registration failed.
   *
   * @param {number} bindingAction - Action returned by Main.wm.addKeybinding().
   * @returns {boolean} Whether keybinding registration failed.
   */
  _isBindingActionFailure(bindingAction) {
    return (
      bindingAction === Meta.KeyBindingAction.NONE || bindingAction === 0
    );
  }

  /**
   * Unregisters a profile keybinding using the stored binding name.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {void}
   */
  _unregisterProfile(profileId) {
    const bindingName = this._registeredBindingNames.get(profileId);

    if (!bindingName) {
      return;
    }

    Main.wm.removeKeybinding(bindingName);
    this._settings.set_strv(bindingName, []);
    this._registeredBindingNames.delete(profileId);
  }

  /**
   * Applies one profile orchestration action.
   *
   * @param {import("./profile-diff.js").ProfileDiffAction} action - Profile action.
   * @returns {void}
   */
  _applyProfileAction(action) {
    switch (action.type) {
      case "register":
        this._registerProfile(action.profileId);
        break;

      case "unregister":
        this._unregisterProfile(action.profileId);
        break;

      case "rebind":
        this._unregisterProfile(action.profileId);
        this._registerProfile(action.profileId);
        break;

      case "destroy":
        this._destroyQuakeMode(action.profileId);
        break;

      case "apply-window-update":
        this._applyWindowUpdate(action.profileId);
        break;
    }
  }

  /**
   * Destroys and forgets a profile quake mode instance.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {void}
   */
  _destroyQuakeMode(profileId) {
    const quakeMode = this._quakeModesByProfileId.get(profileId);

    if (!quakeMode) {
      return;
    }

    quakeMode.destroy();
    this._quakeModesByProfileId.delete(profileId);
  }

  /**
   * Applies window-only profile updates to an existing quake mode.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {void}
   */
  _applyWindowUpdate(profileId) {
    const profile = this._profilesById.get(profileId);
    const quakeMode = this._quakeModesByProfileId.get(profileId);

    if (profile && quakeMode) {
      quakeMode.updateProfile(profile);
    }
  }

  /**
   * Toggles the quake mode bound to a profile hotkey.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {Promise<void>} Promise resolved after toggle handling finishes.
   */
  async _handleProfileHotkey(profileId) {
    const profile = this._profilesById.get(profileId);

    if (!profile) {
      return;
    }

    let quakeMode = this._quakeModesByProfileId.get(profileId);

    if (this._isQuakeModeBusy(quakeMode)) {
      return;
    }

    if (!quakeMode || quakeMode._internalState === QuakeMode.LIFECYCLE.DEAD) {
      const app = this._appSystem.lookup_app(profile.appId);

      if (!app) {
        Main.notify(_(`No application found with id ${profile.appId}.`));
        return;
      }

      quakeMode = new QuakeMode(app, profile, this._patchCoordinator);
      this._quakeModesByProfileId.set(profileId, quakeMode);
    }

    await quakeMode.toggle();
  }

  /**
   * Checks whether a quake mode is still transitioning into existence.
   *
   * @param {QuakeMode | null | undefined} quakeMode - Candidate quake mode.
   * @returns {boolean} Whether the quake mode is busy.
   */
  _isQuakeModeBusy(quakeMode) {
    return (
      !!quakeMode &&
      (quakeMode._internalState === QuakeMode.LIFECYCLE.STARTING ||
        quakeMode._internalState === QuakeMode.LIFECYCLE.CREATED_ACTOR)
    );
  }
}
