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

const RETRYABLE_ACTION_TYPES = new Set(["apply-window-update", "destroy"]);

/**
 * @typedef {object} ProfileAction
 * @property {string} type - Profile action type.
 * @property {string} profileId - Runtime profile id.
 */

/**
 * Tracks failed non-binding profile actions for deterministic reload retries.
 */
export class PendingProfileActions {
  /**
   * Creates an empty pending action queue.
   */
  constructor() {
    this._actionsByKey = new Map();
  }

  /**
   * Merges still-relevant pending actions into the next action list.
   *
   * @param {ProfileAction[]} actions - Newly computed actions.
   * @param {object[]} profiles - Current runtime-valid profiles.
   * @param {Map<string, object>} [quakeModesByProfileId] - Live quake modes keyed by profile id.
   * @returns {ProfileAction[]} Actions with pending retries appended.
   */
  merge(actions, profiles, quakeModesByProfileId = new Map()) {
    this._pruneStaleActions(profiles, quakeModesByProfileId);

    const mergedActions = [...actions];
    const scheduledKeys = new Set(actions.map((action) => this._key(action)));

    for (const [key, action] of this._actionsByKey) {
      if (!scheduledKeys.has(key)) {
        mergedActions.push(action);
        scheduledKeys.add(key);
      }
    }

    return mergedActions;
  }

  /**
   * Records a failed action when it should be retried on a future reload.
   *
   * @param {ProfileAction} action - Failed action.
   * @param {object[]} profiles - Current runtime-valid profiles.
   * @param {Map<string, object>} [quakeModesByProfileId] - Live quake modes keyed by profile id.
   * @returns {void}
   */
  recordFailure(action, profiles, quakeModesByProfileId = new Map()) {
    const runtimeProfileIds = this._runtimeProfileIds(profiles);
    const quakeModeIds = this._quakeModeIds(quakeModesByProfileId);

    if (this._isRelevant(action, runtimeProfileIds, quakeModeIds)) {
      this._actionsByKey.set(this._key(action), { ...action });
    }
  }

  /**
   * Clears a pending action after it applies successfully.
   *
   * @param {ProfileAction} action - Applied action.
   * @returns {void}
   */
  recordSuccess(action) {
    this._actionsByKey.delete(this._key(action));
  }

  /**
   * Clears every pending action.
   *
   * @returns {void}
   */
  clear() {
    this._actionsByKey.clear();
  }

  /**
   * Removes pending actions that no longer target runtime-valid profiles.
   *
   * @param {object[]} profiles - Current runtime-valid profiles.
   * @param {Map<string, object>} quakeModesByProfileId - Live quake modes keyed by profile id.
   * @returns {void}
   */
  _pruneStaleActions(profiles, quakeModesByProfileId) {
    const runtimeProfileIds = this._runtimeProfileIds(profiles);
    const quakeModeIds = this._quakeModeIds(quakeModesByProfileId);

    for (const [key, action] of this._actionsByKey) {
      if (!this._isRelevant(action, runtimeProfileIds, quakeModeIds)) {
        this._actionsByKey.delete(key);
      }
    }
  }

  /**
   * Checks whether a failed action is still relevant enough to retry.
   *
   * @param {ProfileAction} action - Profile action.
   * @param {Set<string>} runtimeProfileIds - Current runtime-valid profile ids.
   * @param {Set<string>} quakeModeIds - Live quake mode profile ids.
   * @returns {boolean} Whether the action should remain pending.
   */
  _isRelevant(action, runtimeProfileIds, quakeModeIds) {
    if (!RETRYABLE_ACTION_TYPES.has(action.type)) {
      return false;
    }

    if (action.type === "destroy") {
      return quakeModeIds.has(action.profileId);
    }

    return runtimeProfileIds.has(action.profileId);
  }

  /**
   * Builds a stable key for one profile action.
   *
   * @param {ProfileAction} action - Profile action.
   * @returns {string} Stable action key.
   */
  _key(action) {
    return `${action.type}:${action.profileId}`;
  }

  /**
   * Returns the set of runtime-valid profile ids.
   *
   * @param {object[]} profiles - Runtime-valid profiles.
   * @returns {Set<string>} Runtime profile ids.
   */
  _runtimeProfileIds(profiles) {
    return new Set(profiles.map((profile) => profile.id));
  }

  /**
   * Returns the set of live quake mode profile ids.
   *
   * @param {Map<string, object>} quakeModesByProfileId - Live quake modes keyed by profile id.
   * @returns {Set<string>} Quake mode profile ids.
   */
  _quakeModeIds(quakeModesByProfileId) {
    return new Set(quakeModesByProfileId.keys());
  }
}
