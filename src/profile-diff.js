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
 * Actions are emitted in deterministic phases:
 * old binding release/removal in previous profile order, non-registering
 * updates in previous profile order, then registrations in next profile order.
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
  const previousIndexesById = createProfileIndexMap(previous);
  const nextIndexesById = createProfileIndexMap(next);
  const actions = [];

  appendOldBindingReleaseActions(
    actions,
    previous,
    nextProfilesById,
    previousIndexesById,
    nextIndexesById
  );
  appendProfileUpdateActions(
    actions,
    previous,
    nextProfilesById,
    previousIndexesById,
    nextIndexesById
  );
  appendProfileRegistrationActions(
    actions,
    next,
    previousProfilesById,
    previousIndexesById,
    nextIndexesById
  );

  return actions;
}

/**
 * Returns a profile list or an empty list for malformed inputs.
 *
 * @param {unknown} profiles - Candidate profile list.
 * @returns {object[]} Safe profile list.
 */
function asProfileList(profiles) {
  return Array.isArray(profiles) ? profiles.filter(isProfileRecord) : [];
}

/**
 * Checks whether a value can participate in profile diffing.
 *
 * @param {unknown} value - Candidate profile value.
 * @returns {boolean} Whether value is a profile-like record.
 */
function isProfileRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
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
 * Creates a lookup map keyed by profile id with profile list positions.
 *
 * @param {object[]} profiles - Profile list.
 * @returns {Map<string, number>} Profile indexes keyed by id.
 */
function createProfileIndexMap(profiles) {
  return new Map(profiles.map((profile, index) => [profile.id, index]));
}

/**
 * Appends old keybinding release and removal actions in previous profile order.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object[]} previousProfiles - Previous profile list.
 * @param {Map<string, object>} nextProfilesById - Next profiles keyed by id.
 * @param {Map<string, number>} previousIndexesById - Previous indexes by id.
 * @param {Map<string, number>} nextIndexesById - Next indexes by id.
 * @returns {void}
 */
function appendOldBindingReleaseActions(
  actions,
  previousProfiles,
  nextProfilesById,
  previousIndexesById,
  nextIndexesById
) {
  for (const previousProfile of previousProfiles) {
    const nextProfile = nextProfilesById.get(previousProfile.id);

    if (!nextProfile) {
      appendProfileRemovalActions(actions, previousProfile);
      continue;
    }

    if (isEnabled(previousProfile) && !isEnabled(nextProfile)) {
      appendProfileRemovalActions(actions, previousProfile);
      continue;
    }

    if (
      isEnabled(previousProfile) &&
      isEnabled(nextProfile) &&
      hasSlotMigrated(previousProfile.id, previousIndexesById, nextIndexesById)
    ) {
      actions.push(createAction("unregister", previousProfile.id));
    }
  }
}

/**
 * Appends actions for removing an enabled runtime profile.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object} profile - Removed or disabled profile.
 * @returns {void}
 */
function appendProfileRemovalActions(actions, profile) {
  if (!isEnabled(profile)) {
    return;
  }

  actions.push(createAction("unregister", profile.id));
  actions.push(createAction("destroy", profile.id));
}

/**
 * Appends non-registering updates for retained enabled profiles.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object[]} previousProfiles - Previous profile list.
 * @param {Map<string, object>} nextProfilesById - Next profiles keyed by id.
 * @param {Map<string, number>} previousIndexesById - Previous indexes by id.
 * @param {Map<string, number>} nextIndexesById - Next indexes by id.
 * @returns {void}
 */
function appendProfileUpdateActions(
  actions,
  previousProfiles,
  nextProfilesById,
  previousIndexesById,
  nextIndexesById
) {
  for (const previousProfile of previousProfiles) {
    const nextProfile = nextProfilesById.get(previousProfile.id);

    if (
      !nextProfile ||
      !isEnabled(previousProfile) ||
      !isEnabled(nextProfile)
    ) {
      continue;
    }

    appendEnabledProfileUpdateActions(actions, previousProfile, nextProfile, {
      allowRebind: !hasSlotMigrated(
        previousProfile.id,
        previousIndexesById,
        nextIndexesById
      ),
    });
  }
}

/**
 * Appends update actions for profiles that remain enabled.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object} previousProfile - Previous enabled profile.
 * @param {object} nextProfile - Next enabled profile.
 * @param {{ allowRebind: boolean }} options - Update behavior options.
 * @returns {void}
 */
function appendEnabledProfileUpdateActions(
  actions,
  previousProfile,
  nextProfile,
  options
) {
  const shouldRebind =
    options.allowRebind && previousProfile.shortcut !== nextProfile.shortcut;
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
 * Appends all registrations in next profile order after old bindings are clear.
 *
 * @param {ProfileDiffAction[]} actions - Mutable action list.
 * @param {object[]} nextProfiles - Next profile list.
 * @param {Map<string, object>} previousProfilesById - Previous profiles keyed by id.
 * @param {Map<string, number>} previousIndexesById - Previous indexes by id.
 * @param {Map<string, number>} nextIndexesById - Next indexes by id.
 * @returns {void}
 */
function appendProfileRegistrationActions(
  actions,
  nextProfiles,
  previousProfilesById,
  previousIndexesById,
  nextIndexesById
) {
  for (const nextProfile of nextProfiles) {
    if (!isEnabled(nextProfile)) {
      continue;
    }

    const previousProfile = previousProfilesById.get(nextProfile.id);

    if (
      !previousProfile ||
      !isEnabled(previousProfile) ||
      hasSlotMigrated(nextProfile.id, previousIndexesById, nextIndexesById)
    ) {
      actions.push(createAction("register", nextProfile.id));
    }
  }
}

/**
 * Checks whether a profile has an enabled runtime binding.
 *
 * @param {object} profile - Profile candidate.
 * @returns {boolean} Whether profile is enabled.
 */
function isEnabled(profile) {
  return profile.enabled === true;
}

/**
 * Checks whether a retained profile moved to a different keybinding slot.
 *
 * @param {string} profileId - Retained profile id.
 * @param {Map<string, number>} previousIndexesById - Previous indexes by id.
 * @param {Map<string, number>} nextIndexesById - Next indexes by id.
 * @returns {boolean} Whether the profile list index changed.
 */
function hasSlotMigrated(profileId, previousIndexesById, nextIndexesById) {
  return previousIndexesById.get(profileId) !== nextIndexesById.get(profileId);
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
