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

/**
 * @typedef {"register" | "unregister" | "rebind" | "destroy" | "apply-window-update"} ProfileDiffActionType
 */

/**
 * @typedef {object} ProfileDiffAction
 * @property {ProfileDiffActionType} type - Orchestration action type.
 * @property {string} profileId - Profile id affected by the action.
 */

/**
 * Creates orchestration actions for profile changes.
 *
 * @param {object[]} previousProfiles - Previously active profile candidates.
 * @param {object[]} nextProfiles - Next profile candidates.
 * @returns {ProfileDiffAction[]} Deterministic profile orchestration actions.
 */
export function diffProfiles(previousProfiles, nextProfiles) {
  const previous = asProfileList(previousProfiles);
  const next = asProfileList(nextProfiles);
  const nextProfilesById = createProfileMap(next);
  const previousProfilesById = createProfileMap(previous);
  const actions = [];

  for (const previousProfile of previous) {
    const nextProfile = nextProfilesById.get(previousProfile.id);

    if (!nextProfile) {
      appendProfileRemovalActions(actions, previousProfile);
      continue;
    }

    if (!previousProfile.enabled && !nextProfile.enabled) {
      continue;
    }

    if (previousProfile.enabled && !nextProfile.enabled) {
      appendProfileRemovalActions(actions, previousProfile);
      continue;
    }

    if (!previousProfile.enabled && nextProfile.enabled) {
      actions.push(createAction("register", nextProfile.id));
      continue;
    }

    appendEnabledProfileUpdateActions(actions, previousProfile, nextProfile);
  }

  for (const nextProfile of next) {
    if (!previousProfilesById.has(nextProfile.id) && nextProfile.enabled) {
      actions.push(createAction("register", nextProfile.id));
    }
  }

  return actions;
}

/**
 * Returns a profile list or an empty list for malformed inputs.
 *
 * @param {unknown} profiles - Candidate profile list.
 * @returns {object[]} Safe profile list.
 */
function asProfileList(profiles) {
  return Array.isArray(profiles) ? profiles : [];
}

/**
 * Creates a lookup map keyed by profile id.
 *
 * @param {object[]} profiles - Profile list.
 * @returns {Map<string, object>} Profiles keyed by id.
 */
function createProfileMap(profiles) {
  return new Map(profiles.map((profile) => [profile.id, profile]));
}

/**
 * Appends actions for removing an enabled runtime profile.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object} profile - Removed or disabled profile.
 * @returns {void}
 */
function appendProfileRemovalActions(actions, profile) {
  if (!profile.enabled) {
    return;
  }

  actions.push(createAction("unregister", profile.id));
  actions.push(createAction("destroy", profile.id));
}

/**
 * Appends update actions for profiles that remain enabled.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object} previousProfile - Previous enabled profile.
 * @param {object} nextProfile - Next enabled profile.
 * @returns {void}
 */
function appendEnabledProfileUpdateActions(
  actions,
  previousProfile,
  nextProfile
) {
  const shouldRebind = previousProfile.shortcut !== nextProfile.shortcut;
  const shouldDestroy =
    previousProfile.appId !== nextProfile.appId ||
    previousProfile.launchArgs !== nextProfile.launchArgs;
  const shouldApplyWindowUpdate =
    !shouldDestroy &&
    !areWindowConfigsEqual(previousProfile.window, nextProfile.window);

  if (shouldRebind) {
    actions.push(createAction("rebind", nextProfile.id));
  }

  if (shouldDestroy) {
    actions.push(createAction("destroy", nextProfile.id));
  }

  if (shouldApplyWindowUpdate) {
    actions.push(createAction("apply-window-update", nextProfile.id));
  }
}

/**
 * Compares normalized window config objects without depending on key order.
 *
 * @param {unknown} previousWindow - Previous window config.
 * @param {unknown} nextWindow - Next window config.
 * @returns {boolean} Whether the window configs are equivalent.
 */
function areWindowConfigsEqual(previousWindow, nextWindow) {
  const previous = asRecord(previousWindow);
  const next = asRecord(nextWindow);
  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);

  if (previousKeys.length !== nextKeys.length) {
    return false;
  }

  return previousKeys.every(
    (key) => Object.hasOwn(next, key) && previous[key] === next[key]
  );
}

/**
 * Returns a record or an empty record for malformed values.
 *
 * @param {unknown} value - Candidate record.
 * @returns {Record<string, unknown>} Safe record.
 */
function asRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return value;
}

/**
 * Creates a profile diff action.
 *
 * @param {ProfileDiffActionType} type - Action type.
 * @param {string} profileId - Profile id.
 * @returns {ProfileDiffAction} Profile diff action.
 */
function createAction(type, profileId) {
  return { type, profileId };
}
