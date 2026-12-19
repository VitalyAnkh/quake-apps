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

import { createProfileId, DEFAULT_PROFILE_WINDOW, normalizeProfile } from "./profile-store.js";
import { validateProfiles } from "./profile-validation.js";

/**
 * @typedef {import('./profile-validation.js').ProfileValidationError} ProfileValidationError
 */

/**
 * @typedef {object} ProfilePreferencesValidationOptions
 * @property {(shortcut: string) => boolean} [isShortcutAcceleratorValid] -
 *   Optional shortcut syntax validator supplied by the GJS preferences UI.
 */

/**
 * @typedef {object} ProfilePreferencesLoadResult
 * @property {object[]} profiles - Normalized profiles when raw storage is usable.
 * @property {ProfileValidationError[]} loadErrors - Raw storage load diagnostics.
 * @property {boolean} validRaw - Whether raw storage was parseable as a list.
 */

/**
 * Returns the active switch value for a profile.
 *
 * @param {object} profile - Profile to inspect.
 * @returns {boolean} Switch active state.
 */
export function isProfileEnabledActive(profile) {
  return profile?.enabled === true;
}

/**
 * Creates an isolated profile copy for the editor while repairing fields that
 * are not directly editable in the profile dialog.
 *
 * @param {object} profile - Profile to clone for editing.
 * @returns {object} Editable profile copy.
 */
export function normalizeProfileForPreferencesEdit(profile) {
  const editableProfile = JSON.parse(JSON.stringify(profile));
  const editableId = isNonEmptyString(editableProfile.id)
    ? editableProfile.id
    : createProfileId();

  return {
    ...editableProfile,
    id: editableId,
    enabled: isProfileEnabledActive(editableProfile),
  };
}

/**
 * Loads profiles for preferences while distinguishing empty lists from damaged raw storage.
 *
 * @param {string} rawJson - Raw JSON string from GSettings.
 * @param {{ warn?: (message: string) => void }} [options] - Diagnostics hooks.
 * @returns {ProfilePreferencesLoadResult} Preferences load result.
 */
export function loadProfilesForPreferences(rawJson, options = {}) {
  if (!rawJson) {
    return createProfilePreferencesLoadResult([]);
  }

  let parsed;

  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    options.warn?.(`Invalid profiles JSON: ${error.message}`);

    return createProfilePreferencesLoadFailure(
      createValidationError({
        code: "invalid-profiles-json",
        scope: "profiles",
        value: rawJson,
      })
    );
  }

  if (!Array.isArray(parsed)) {
    options.warn?.("Invalid profiles JSON: expected an array");

    return createProfilePreferencesLoadFailure(
      createValidationError({
        code: "invalid-profiles",
        scope: "profiles",
        value: parsed,
      })
    );
  }

  return createProfilePreferencesLoadResult(
    parsed.map((profile) => normalizeProfile(profile))
  );
}

/**
 * Apply a row action to the latest list, not to the rendering snapshot.
 * An ambiguous or missing ID can only be repaired by deleting an unchanged row.
 *
 * @param {object[]} latest - Profiles read just before writing.
 * @param {object[]} rendered - Snapshot used to build the row.
 * @param {number} index - Row in the rendering snapshot.
 * @param {boolean|null} enabled - Desired state, or null to delete the row.
 * @param {ProfilePreferencesValidationOptions} [options] - Validation hooks.
 * @returns {{valid: boolean, profiles: object[], errors: ProfileValidationError[]}} Result.
 */
export function buildProfileRowCandidate(latest, rendered, index, enabled, options = {}) {
    const original = rendered[index];
    const id = original.id;
    const originalCount = rendered.filter(row => row.id === id).length;
    const unique = !!id && originalCount === 1;
    const matches = latest.filter(row => row.id === id);
    const currentIndex = unique ? latest.indexOf(matches[0]) : index;
    const current = latest[currentIndex];
    const deleting = enabled === null;
    if (!current || matches.length !== originalCount ||
        (!unique && !deleting) || current.appId !== original.appId ||
        (deleting && !profilesMatchOriginal(current, original))) {
        return {
            valid: false, profiles: latest,
            errors: [createValidationError({
                code: "profile-changed", scope: "profile", profileIndex: index, profileId: id,
            })],
        };
    }
    return deleting
        ? buildProfileDeleteCandidateByIndex(latest, currentIndex, options)
        : buildProfileEnableToggleCandidate(latest, id, enabled, options);
}

/**
 * Builds and validates the profile list that would be saved by deleting a profile.
 *
 * The current list may already be damaged; only the post-delete candidate is
 * validated so removing the damaged profile can repair preferences state.
 *
 * @param {object[]} profiles - Current profiles.
 * @param {string} profileId - Profile id to delete.
 * @param {ProfilePreferencesValidationOptions} [options] - Validation hooks.
 * @returns {{ valid: boolean, profiles: object[], errors: ProfileValidationError[] }} Candidate result.
 */
export function buildProfileDeleteCandidate(profiles, profileId, options = {}) {
  const nextProfiles = profiles.filter((profile) => profile.id !== profileId);
  const nextValidation = validateProfilePreferences(nextProfiles, options);

  if (!nextValidation.valid) {
    return {
      valid: false,
      profiles,
      errors: nextValidation.errors,
    };
  }

  return {
    valid: true,
    profiles: nextProfiles,
    errors: [],
  };
}

/**
 * Builds and validates the profile list that would be saved by deleting one row.
 *
 * Deleting by index keeps damaged rows with identical or missing ids distinct.
 * The candidate list is returned even when validation fails so callers and tests
 * can inspect the exact one-row deletion without writing invalid preferences.
 *
 * @param {object[]} profiles - Current profiles.
 * @param {number} profileIndex - Zero-based row index to delete.
 * @param {ProfilePreferencesValidationOptions} [options] - Validation hooks.
 * @returns {{ valid: boolean, profiles: object[], errors: ProfileValidationError[] }} Candidate result.
 */
export function buildProfileDeleteCandidateByIndex(
  profiles,
  profileIndex,
  options = {}
) {
  const nextProfiles = profiles.filter(
    (_profile, currentIndex) => currentIndex !== profileIndex
  );
  const nextValidation = validateProfilePreferences(nextProfiles, options);

  if (!nextValidation.valid) {
    return {
      valid: false,
      profiles: nextProfiles,
      errors: nextValidation.errors,
    };
  }

  return {
    valid: true,
    profiles: nextProfiles,
    errors: [],
  };
}

/**
 * Builds and validates the profile list that would be saved by an enable toggle.
 *
 * Existing invalid lists are rejected before applying the toggle so preferences
 * never use a switch event to silently rewrite damaged stored profile data.
 *
 * @param {object[]} profiles - Current profiles.
 * @param {string} profileId - Profile id to update.
 * @param {boolean} enabled - Next enabled value.
 * @param {ProfilePreferencesValidationOptions} [options] - Validation hooks.
 * @returns {{ valid: boolean, profiles: object[], errors: ProfileValidationError[] }} Candidate result.
 */
export function buildProfileEnableToggleCandidate(
  profiles,
  profileId,
  enabled,
  options = {}
) {
  const currentValidation = validateProfilePreferences(profiles, options);

  if (!currentValidation.valid) {
    return {
      valid: false,
      profiles,
      errors: currentValidation.errors,
    };
  }

  const nextProfiles = profiles.map((profile) => {
    if (profile.id !== profileId) {
      return profile;
    }

    return {
      ...profile,
      enabled,
    };
  });
  const nextValidation = validateProfilePreferences(nextProfiles, options);

  if (!nextValidation.valid) {
    return {
      valid: false,
      profiles,
      errors: nextValidation.errors,
    };
  }

  return {
    valid: true,
    profiles: nextProfiles,
    errors: [],
  };
}

/**
 * Builds and validates the profile list that would be saved from the editor.
 *
 * Existing edits prefer the stable original id. Damaged source rows without a
 * usable id may be repaired by index only when the latest row still matches the
 * original profile snapshot. New profiles append to the latest list.
 *
 * @param {object[]} profiles - Latest profiles.
 * @param {object} savedProfile - Profile emitted by the editor.
 * @param {object} params - Merge parameters.
 * @param {boolean} params.isNew - Whether the editor is adding a new profile.
 * @param {number | null} [params.originalIndex] - Original row index for edits.
 * @param {string | null} [params.originalId] - Original profile id for fallback merge.
 * @param {object | null} [params.originalProfile] - Snapshot taken when opening the editor.
 * @param {ProfilePreferencesValidationOptions} [params.validationOptions] - Validation hooks.
 * @returns {{ valid: boolean, shouldWrite: boolean, profiles: object[], errors: ProfileValidationError[] }} Candidate result.
 */
export function buildProfileSaveCandidate(
  profiles,
  savedProfile,
  {
    isNew,
    originalIndex = null,
    originalId = null,
    originalProfile = null,
    validationOptions = {},
  } = {}
) {
  const mergeResult = buildMergedProfileList(profiles, savedProfile, {
    isNew,
    originalIndex,
    originalId,
    originalProfile,
  });

  if (!mergeResult.valid) {
    return {
      valid: false,
      shouldWrite: false,
      profiles,
      errors: [
        createValidationError({
          code: "profile-changed",
          scope: "profile",
          profileIndex: originalIndex,
          profileId: getValidMergeId(originalId),
        }),
      ],
    };
  }

  const nextProfiles = mergeResult.profiles;
  const validation = validateProfilePreferences(
    nextProfiles,
    validationOptions
  );

  if (!validation.valid) {
    return {
      valid: false,
      shouldWrite: false,
      profiles: nextProfiles,
      errors: validation.errors,
    };
  }

  return {
    valid: true,
    shouldWrite: true,
    profiles: nextProfiles,
    errors: [],
  };
}

/**
 * Validates a candidate before writing it to persistent preferences.
 *
 * @param {object[]} profiles - Candidate profiles.
 * @param {ProfilePreferencesValidationOptions} [options] - Validation hooks.
 * @returns {{ valid: boolean, shouldWrite: boolean, profiles: object[], errors: ProfileValidationError[] }} Save candidate result.
 */
export function validateProfileSaveCandidate(profiles, options = {}) {
  const validation = validateProfilePreferences(profiles, options);

  if (!validation.valid) {
    return {
      valid: false,
      shouldWrite: false,
      profiles,
      errors: validation.errors,
    };
  }

  return {
    valid: true,
    shouldWrite: true,
    profiles,
    errors: [],
  };
}

/**
 * Validates profiles before preferences save.
 *
 * @param {unknown} profiles - Candidate profiles.
 * @param {ProfilePreferencesValidationOptions} [options] - Validation hooks.
 * @returns {{ valid: boolean, errors: ProfileValidationError[] }} Validation result.
 */
export function validateProfilePreferences(profiles, options = {}) {
  const validation = validateProfiles(profiles);
  const errors = [...validation.errors];

  appendShortcutAcceleratorErrors(
    profiles,
    options.isShortcutAcceleratorValid,
    errors
  );

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Formats validation diagnostics for display without leaking stable error codes.
 *
 * @param {ProfileValidationError[]} errors - Validation errors.
 * @param {Map<string, string>} messages - User-readable messages by error code.
 * @param {string} fallbackMessage - Message for unknown or empty diagnostics.
 * @returns {string} Display body.
 */
export function formatProfileValidationErrors(
  errors,
  messages,
  fallbackMessage
) {
  const body = errors
    .map((error) => messages.get(error.code) ?? fallbackMessage)
    .join("\n");

  return body || fallbackMessage;
}

/**
 * Adds accelerator syntax errors when a GJS validator is available.
 *
 * @param {unknown} profiles - Candidate profiles.
 * @param {(shortcut: string) => boolean} isShortcutAcceleratorValid - Shortcut validator.
 * @param {ProfileValidationError[]} errors - Mutable validation errors.
 * @returns {void}
 */
function appendShortcutAcceleratorErrors(
  profiles,
  isShortcutAcceleratorValid,
  errors
) {
  if (
    !Array.isArray(profiles) ||
    typeof isShortcutAcceleratorValid !== "function"
  ) {
    return;
  }

  const rejected = new Set(errors.filter(e => e.code === "unsafe-shortcut").map(e => e.profileIndex));
  for (const [profileIndex, profile] of profiles.entries()) {
    if (!isProfileRecord(profile) || !isNonEmptyString(profile.shortcut)) {
      continue;
    }

    if (rejected.has(profileIndex) || isShortcutValid(profile.shortcut, isShortcutAcceleratorValid)) {
      continue;
    }

    errors.push(
      createValidationError({
        code: "invalid-shortcut-accelerator",
        scope: "profile",
        field: "shortcut",
        profileIndex,
        profileId: getProfileDiagnosticId(profile),
        value: profile.shortcut,
      })
    );
  }
}

/**
 * Creates a successful raw preferences load result.
 *
 * @param {object[]} profiles - Normalized profiles.
 * @returns {ProfilePreferencesLoadResult} Load result.
 */
function createProfilePreferencesLoadResult(profiles) {
  return {
    profiles,
    loadErrors: [],
    validRaw: true,
  };
}

/**
 * Creates a failed raw preferences load result.
 *
 * @param {ProfileValidationError} error - Load diagnostic.
 * @returns {ProfilePreferencesLoadResult} Load result.
 */
function createProfilePreferencesLoadFailure(error) {
  return {
    profiles: [],
    loadErrors: [error],
    validRaw: false,
  };
}

/**
 * Builds the editor save candidate before validation.
 *
 * @param {object[]} profiles - Latest profile list.
 * @param {object} savedProfile - Saved profile.
 * @param {object} params - Merge parameters.
 * @param {boolean} params.isNew - Whether this is a new profile.
 * @param {number | null} params.originalIndex - Original row index.
 * @param {string | null} params.originalId - Original profile id.
 * @param {object | null} params.originalProfile - Original profile snapshot.
 * @returns {{ valid: boolean, profiles: object[] }} Merged profile list result.
 */
function buildMergedProfileList(
  profiles,
  savedProfile,
  { isNew, originalIndex, originalId, originalProfile }
) {
  if (isNew) {
    return createProfileMergeResult([...profiles, savedProfile]);
  }

  const mergeId = getValidMergeId(originalId);

  if (mergeId !== null) {
    const idMatchIndex = profiles.findIndex(
      (profile) => profile.id === mergeId
    );

    if (idMatchIndex === -1) {
      return createProfileMergeConflict(profiles);
    }

    const merged = originalProfile
      ? mergeEditedProfile(originalProfile, savedProfile, profiles[idMatchIndex])
      : savedProfile;
    return merged
      ? createProfileMergeResult(replaceProfileAtIndex(profiles, idMatchIndex, merged))
      : createProfileMergeConflict(profiles);
  }

  if (
    isProfileIndexInRange(profiles, originalIndex) &&
    profilesMatchOriginal(profiles[originalIndex], originalProfile)
  ) {
    return createProfileMergeResult(
      replaceProfileAtIndex(profiles, originalIndex, savedProfile)
    );
  }

  return createProfileMergeConflict(profiles);
}

/**
 * Applies the editor's scalar changes to the latest record, including window
 * fields individually. Unknown fields are not editor-owned and pass through.
 *
 * @param {object} original - Normalized record when opened.
 * @param {object} draft - Values submitted by the editor.
 * @param {object} latest - Latest normalized record from storage.
 * @returns {object | null} Merged record, or null for a divergent edit to the same field.
 */
function mergeEditedProfile(original, draft, latest) {
  const merged = { ...latest, window: { ...latest.window } };
  for (const [keys, before, edited, current, target] of [
    [["appId", "shortcut", "launchArgs", "enabled"], original, draft, latest, merged],
    [Object.keys(DEFAULT_PROFILE_WINDOW), original.window, draft.window, latest.window, merged.window],
  ]) {
    for (const key of keys) {
      if (edited[key] === before[key]) continue;
      if (current[key] !== before[key] && current[key] !== edited[key]) return null;
      target[key] = edited[key];
    }
  }
  return merged;
}

/**
 * Checks whether a profile index still references the latest profile list.
 *
 * @param {object[]} profiles - Latest profile list.
 * @param {number | null} profileIndex - Candidate profile index.
 * @returns {boolean} Whether the index is in range.
 */
function isProfileIndexInRange(profiles, profileIndex) {
  return (
    Number.isInteger(profileIndex) &&
    profileIndex >= 0 &&
    profileIndex < profiles.length
  );
}

/**
 * Creates a successful profile merge result.
 *
 * @param {object[]} profiles - Merged profiles.
 * @returns {{ valid: boolean, profiles: object[] }} Merge result.
 */
function createProfileMergeResult(profiles) {
  return {
    valid: true,
    profiles,
  };
}

/**
 * Creates a failed profile merge result without changing the latest profile list.
 *
 * @param {object[]} profiles - Latest profiles.
 * @returns {{ valid: boolean, profiles: object[] }} Merge result.
 */
function createProfileMergeConflict(profiles) {
  return {
    valid: false,
    profiles,
  };
}

/**
 * Replaces exactly one profile row.
 *
 * @param {object[]} profiles - Source profiles.
 * @param {number} profileIndex - Row to replace.
 * @param {object} savedProfile - Replacement profile.
 * @returns {object[]} Profiles with the replacement row.
 */
function replaceProfileAtIndex(profiles, profileIndex, savedProfile) {
  return profiles.map((profile, currentIndex) =>
    currentIndex === profileIndex ? savedProfile : profile
  );
}

/**
 * Checks that an id-less profile row still matches the row opened by the editor.
 *
 * @param {object} profile - Latest row at the original index.
 * @param {object | null} originalProfile - Profile snapshot captured when editing started.
 * @returns {boolean} Whether the row is still the same damaged profile.
 */
function profilesMatchOriginal(profile, originalProfile) {
  if (!isProfileRecord(originalProfile)) {
    return false;
  }

  return JSON.stringify(profile) === JSON.stringify(originalProfile);
}

/**
 * Returns a usable merge id.
 *
 * @param {unknown} profileId - Candidate profile id.
 * @returns {string | null} Valid merge id.
 */
function getValidMergeId(profileId) {
  return isNonEmptyString(profileId) ? profileId : null;
}

/**
 * Safely checks one shortcut with an injected accelerator validator.
 *
 * @param {string} shortcut - Shortcut accelerator string.
 * @param {(shortcut: string) => boolean} isShortcutAcceleratorValid - Shortcut validator.
 * @returns {boolean} Whether the shortcut is valid.
 */
function isShortcutValid(shortcut, isShortcutAcceleratorValid) {
  try {
    return isShortcutAcceleratorValid(shortcut) === true;
  } catch {
    return false;
  }
}

/**
 * Checks whether a value can be inspected as a profile object.
 *
 * @param {unknown} profile - Candidate profile.
 * @returns {profile is object} Whether the candidate is a profile record.
 */
function isProfileRecord(profile) {
  return (
    typeof profile === "object" && profile !== null && !Array.isArray(profile)
  );
}

/**
 * Checks whether a value is a non-empty string.
 *
 * @param {unknown} value - Candidate value.
 * @returns {value is string} Whether value is a non-empty string.
 */
function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

/**
 * Returns the profile id when it is safe for diagnostics.
 *
 * @param {object} profile - Profile to inspect.
 * @returns {string | null} Diagnostic profile id.
 */
function getProfileDiagnosticId(profile) {
  if (typeof profile.id === "string") {
    return profile.id;
  }

  return null;
}

/**
 * Creates a stable validation diagnostic object.
 *
 * @param {Partial<ProfileValidationError>} error - Diagnostic fields.
 * @returns {ProfileValidationError} Validation diagnostic.
 */
function createValidationError(error) {
  return {
    code: error.code,
    scope: error.scope,
    field: error.field ?? null,
    profileIndex: error.profileIndex ?? null,
    profileId: error.profileId ?? null,
    otherProfileIndex: error.otherProfileIndex ?? null,
    otherProfileId: error.otherProfileId ?? null,
    value: error.value ?? null,
    limit: error.limit ?? null,
    count: error.count ?? null,
  };
}
