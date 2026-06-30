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

  return {
    ...editableProfile,
    enabled: isProfileEnabledActive(editableProfile),
  };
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

  for (const [profileIndex, profile] of profiles.entries()) {
    if (!isProfileRecord(profile) || !isNonEmptyString(profile.shortcut)) {
      continue;
    }

    if (isShortcutValid(profile.shortcut, isShortcutAcceleratorValid)) {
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
