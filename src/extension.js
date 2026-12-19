/*
 * Quake Apps for GNOME Shell 45+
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

import GLib from "gi://GLib";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import {
  Extension,
  gettext as _,
} from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { ClientRegistry } from "./client-registry.js";
import { isHotkeyRuntimeReady } from "./extension-runtime-guards.js";
import { PendingProfileActions } from "./pending-profile-actions.js";
import { ProfileBindingController } from "./profile-binding-controller.js";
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

const CLIENT_STATE = "quake-apps-clients-v1";
const CLIENT_TYPE = "a(ssus)";

/**
 * Load identities from the current desktop session, not from user preferences.
 *
 * @param {string|null} [snapshot] - Latest state handed off by this instance.
 * @returns {ClientRegistry} Bounded registry shared by this generation's modes.
 */
function loadClients(snapshot) {
  const shell = Shell.Global.get();
  let rows;
  try {
    rows = typeof snapshot === "string"
      ? JSON.parse(snapshot)
      : shell.get_runtime_state(CLIENT_TYPE, CLIENT_STATE)?.deepUnpack();
  } catch (error) {
    console.warn(`Quake Apps: could not read session identities: ${error}`);
  }
  return new ClientRegistry(rows, records => shell.set_runtime_state(
    CLIENT_STATE, records.length ? new GLib.Variant(CLIENT_TYPE, records) : null
  ));
}

export default class QuakeAppsExtension extends Extension {
  enable() {
    this._isEnabled = true;
    this._isDisposed = false;
    this._runtimeGeneration = Symbol("quake-apps-runtime");
    this._settings = this.getSettings();
    this._appSystem = Shell.AppSystem.get_default();
    this._clients = loadClients(this._clientSnapshot);
    this._clientSnapshot = null;
    this._profiles = [];
    this._profilesById = new Map();
    this._quakeModesByProfileId = new Map();
    this._pendingDestroyQuakeModesByProfileId = new Map();
    this._registeredBindingNames = new Map();
    // Keep failed removals across enable/disable without retaining Shell objects.
    this._pendingRemovalBindingNames ??= new Set();
    this._profileSlots = new Map();
    this._profilesChangedId = null;
    this._pendingProfileActions = new PendingProfileActions();
    this._bindingController = new ProfileBindingController({
      settings: this._settings,
      windowManager: Main.wm,
      bindingFlags: Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
      actionModes: PROFILE_ACTION_MODES,
      failureAction: Meta.KeyBindingAction.NONE,
      registeredBindingNames: this._registeredBindingNames,
      pendingRemovalBindingNames: this._pendingRemovalBindingNames,
      warn: (message) => console.warn(message),
      notify: (message) => Main.notify(_(message)),
    });
    this._patchCoordinator = new ShellPatchCoordinator();
    this._patchCoordinator.install();

    this._profilesChangedId = this._settings.connect("changed::profiles", () =>
      this._reloadProfiles()
    );
    this._bindingController.retryPendingBindingRemovals();
    this._reloadProfiles();
  }

  disable() {
    this._isEnabled = false;
    this._isDisposed = true;
    this._runtimeGeneration = null;

    const cleanupStep = (description, callback) => {
      try {
        callback();
      } catch (error) {
        console.warn(
          `Quake Apps disable cleanup failed while ${description}: ${error}`
        );
      }
    };

    try {
      if (this._registeredBindingNames) {
        for (const profileId of [...this._registeredBindingNames.keys()]) {
          cleanupStep(`unregistering profile ${profileId}`, () =>
            this._unregisterProfile(profileId)
          );
        }
      }

      cleanupStep("clearing profile shortcut slots", () =>
        this._bindingController?.clearProfileShortcutSlots()
      );

      if (this._quakeModesByProfileId) {
        for (const profileId of [...this._quakeModesByProfileId.keys()]) {
          cleanupStep(`destroying profile ${profileId}`, () =>
            this._destroyQuakeMode(profileId)
          );
        }

        cleanupStep("clearing profile mode registry", () =>
          this._quakeModesByProfileId?.clear()
        );
      }

      if (this._pendingDestroyQuakeModesByProfileId) {
        for (const [profileId, quakeMode] of [
          ...this._pendingDestroyQuakeModesByProfileId.entries(),
        ]) {
          cleanupStep(`destroying pending profile ${profileId}`, () => {
            quakeMode.destroy();
            this._pendingDestroyQuakeModesByProfileId?.delete(profileId);
          });
        }

        cleanupStep("clearing pending profile mode registry", () =>
          this._pendingDestroyQuakeModesByProfileId?.clear()
        );
      }

      cleanupStep("disconnecting profile settings", () => {
        if (this._settings && this._profilesChangedId) {
          this._settings.disconnect(this._profilesChangedId);
        }
      });

      cleanupStep("uninstalling shell patch coordinator", () =>
        this._patchCoordinator?.uninstall()
      );
    } finally {
      this._settings = null;
      this._appSystem = null;
      // Runtime state writes are asynchronous. Carry even an empty snapshot
      // across a quick re-enable, without retaining the registry or Shell.
      if (this._clients)
        this._clientSnapshot = JSON.stringify(this._clients.snapshot());
      this._clients = null;
      this._profiles = [];
      this._profilesById = null;
      this._quakeModesByProfileId = null;
      this._pendingDestroyQuakeModesByProfileId = null;
      this._registeredBindingNames = null;
      this._profileSlots = null;
      this._bindingController = null;
      this._pendingProfileActions?.clear();
      this._pendingProfileActions = null;
      this._runtimeGeneration = null;
      this._profilesChangedId = null;
      this._patchCoordinator = null;
    }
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
        console.warn(`Invalid Quake Apps profile: ${JSON.stringify(error)}`);
      }
    }

    this._clients?.reconcile(loadedProfiles);
    const nextProfiles = getValidRuntimeProfiles(loadedProfiles);
    const actions = this._pendingProfileActions.merge(
      this._bindingController.includeMissingRegistrationActions(
        diffProfiles(this._profiles, nextProfiles),
        nextProfiles
      ),
      nextProfiles,
      this._getRetriableQuakeModesByProfileId()
    );

    this._rebuildProfileMaps(nextProfiles);

    try {
      for (const action of actions) {
        try {
          if (this._applyProfileAction(action)) {
            this._pendingProfileActions.recordSuccess(action);
          }
        } catch (error) {
          this._pendingProfileActions.recordFailure(
            action,
            nextProfiles,
            this._getRetriableQuakeModesByProfileId()
          );
          console.warn(
            `Unable to apply Quake Apps profile action ${JSON.stringify(action)}: ${error}`
          );
        }
      }
    } finally {
      try {
        this._bindingController.sweepProfileShortcutSlots();
      } catch (error) {
        console.warn(`Unable to sweep Quake Apps shortcut slots: ${error}`);
      }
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
   * Registers a profile keybinding from the current runtime slot map.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {boolean} Whether the binding was accepted.
   */
  _registerProfile(profileId) {
    const profile = this._profilesById.get(profileId);
    const slot = this._profileSlots.get(profileId);

    if (!profile || slot === undefined) {
      return false;
    }

    const runtimeGeneration = this._runtimeGeneration;

    return this._bindingController.registerProfile(
      profile,
      slot,
      (activation) => () =>
        this._handleProfileHotkey(
          profileId,
          runtimeGeneration,
          activation.bindingName,
          activation.token
        ).catch((reason) => console.log(reason))
    );
  }

  /**
   * Unregisters a profile keybinding using the stored binding name.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {boolean} Whether the binding was removed.
   */
  _unregisterProfile(profileId) {
    return this._bindingController?.unregisterProfile(profileId) ?? false;
  }

  /**
   * Applies one profile orchestration action.
   *
   * @param {import("./profile-diff.js").ProfileDiffAction} action - Profile action.
   * @returns {boolean} Whether the action applied.
   */
  _applyProfileAction(action) {
    switch (action.type) {
      case "register":
        return this._registerProfile(action.profileId);

      case "unregister":
        return this._unregisterProfile(action.profileId);

      case "rebind":
        if (this._unregisterProfile(action.profileId)) {
          return this._registerProfile(action.profileId);
        }

        return false;

      case "destroy":
        this._destroyQuakeMode(action.profileId);
        return true;

      case "apply-window-update":
        this._applyWindowUpdate(action.profileId);
        return true;

      default:
        console.warn(
          `Unknown Quake Apps profile action: ${JSON.stringify(action)}`
        );
        return false;
    }
  }

  /**
   * Destroys and forgets a profile quake mode instance.
   *
   * @param {string} profileId - Runtime profile id.
   * @returns {void}
   */
  _destroyQuakeMode(profileId) {
    const pendingMode =
      this._pendingDestroyQuakeModesByProfileId?.get(profileId);
    const activeMode = this._quakeModesByProfileId?.get(profileId);
    const quakeMode = pendingMode ?? activeMode;

    if (!quakeMode) {
      return;
    }

    if (!pendingMode) {
      this._quakeModesByProfileId?.delete(profileId);
      this._pendingDestroyQuakeModesByProfileId?.set(profileId, quakeMode);
    }

    quakeMode.destroy();
    this._pendingDestroyQuakeModesByProfileId?.delete(profileId);
  }

  /**
   * Returns all quake mode handles that keep destroy actions retryable.
   *
   * @returns {Map<string, QuakeMode>} Active and pending-destroy mode handles.
   */
  _getRetriableQuakeModesByProfileId() {
    const quakeModesByProfileId = new Map(
      this._quakeModesByProfileId?.entries() ?? []
    );

    for (const [profileId, quakeMode] of [
      ...(this._pendingDestroyQuakeModesByProfileId?.entries() ?? []),
    ]) {
      quakeModesByProfileId.set(profileId, quakeMode);
    }

    return quakeModesByProfileId;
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
   * @param {symbol} runtimeGeneration - Runtime generation captured by the keybinding handler.
   * @param {string} bindingName - Binding name captured by the keybinding handler.
   * @param {symbol} bindingToken - Binding token captured by the keybinding handler.
   * @returns {Promise<void>} Promise resolved after toggle handling finishes.
   */
  async _handleProfileHotkey(
    profileId,
    runtimeGeneration,
    bindingName,
    bindingToken
  ) {
    if (
      !isHotkeyRuntimeReady(this, runtimeGeneration, {
        profileId,
        bindingName,
        token: bindingToken,
      })
    ) {
      return;
    }

    const profile = this._profilesById.get(profileId);

    if (!profile) {
      return;
    }

    if (this._pendingDestroyQuakeModesByProfileId?.has(profileId)) {
      const destroyAction = { type: "destroy", profileId };

      try {
        this._destroyQuakeMode(profileId);
        this._pendingProfileActions?.recordSuccess(destroyAction);
      } catch (error) {
        this._pendingProfileActions?.recordFailure(
          destroyAction,
          this._profiles,
          this._getRetriableQuakeModesByProfileId()
        );
        console.warn(
          `Unable to destroy stale Quake Apps profile ${profileId} before hotkey toggle: ${error}`
        );
        return;
      }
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

      quakeMode = new QuakeMode(app, profile, this._patchCoordinator, this._clients);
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
    return quakeMode?._internalState === QuakeMode.LIFECYCLE.STARTING;
  }
}
