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

import { MAX_PROFILE_COUNT } from "./profile-store.js";

const MODIFIERS = new Map([
    ["ctrl", "control"], ["ctl", "control"], ["primary", "control"],
    ["control", "control"], ["alt", "alt"], ["super", "super"],
    ["shift", "shift"], ["meta", "meta"], ["hyper", "hyper"],
]);

/**
 * Decode GTK accelerator names without loading GTK in Shell. Function keys
 * and dedicated hardware keys can stand alone; Shift alone still types text.
 *
 * @param {string} shortcut - Stored accelerator.
 * @returns {string|null} Comparison key, or null for unsafe global bindings.
 */
export function globalShortcutKey(shortcut) {
    if (!isNonEmptyString(shortcut)) return null;
    const parts = shortcut.toLowerCase().split(">");
    const key = parts.pop().replace(/^xf86/, "");
    if (!key || /[<>\s]/.test(key)) return null;
    const mods = new Set();
    for (const part of parts) {
        const modifier = MODIFIERS.get(part.slice(1));
        if (!part.startsWith("<") || !modifier) return null;
        mods.add(modifier);
    }
    if (!mods.size || (mods.size === 1 && mods.has("shift"))) {
        // Keep the traditional Quake key and common dedicated hardware keys.
        const dedicated = /^(?:grave|asciitilde|f(?:[1-9]|[12]\d|3[0-5])|pause|break|print|scroll_lock|menu|(?:audio|monbrightness|kbdbrightness|launch)[a-z0-9]+)$/;
        if (!dedicated.test(key)) return null;
    }
    return [...mods].sort().concat(key).join("+");
}

const REQUIRED_PROFILE_FIELDS = Object.freeze([
  Object.freeze({ field: "id", code: "missing-id" }),
  Object.freeze({ field: "appId", code: "missing-app" }),
  Object.freeze({ field: "shortcut", code: "missing-shortcut" }),
]);

const UNIQUE_PROFILE_FIELDS = Object.freeze([
  Object.freeze({ field: "id", code: "duplicate-id" }),
  Object.freeze({ field: "appId", code: "duplicate-app" }),
  Object.freeze({ field: "shortcut", code: "duplicate-shortcut" }),
]);

/**
 * @typedef {object} SeenProfile
 * @property {string | null} profileId - First profile id for a unique field value.
 * @property {number} profileIndex - First profile index for a unique field value.
 */

/**
 * @typedef {object} ProfileValidationError
 * @property {string} code - Stable validation error code.
 * @property {"profile" | "profiles"} scope - Error target scope.
 * @property {string | null} field - Profile field associated with the error.
 * @property {number | null} profileIndex - Zero-based profile row index.
 * @property {string | null} profileId - Profile id when available.
 * @property {number | null} otherProfileIndex - Other profile row index.
 * @property {string | null} otherProfileId - Other profile id when available.
 * @property {unknown} value - Invalid or conflicting value.
 * @property {number | null} limit - Supported limit for bounded errors.
 * @property {number | null} count - Actual count for bounded errors.
 */

/**
 * Validates profiles for preferences and runtime use.
 * Validation covers the complete profile list, including disabled profiles, so
 * preferences diagnostics and runtime filtering share one fail-closed invariant.
 *
 * @param {unknown} profiles - Normalized profile list.
 * @returns {{ valid: boolean, errors: ProfileValidationError[] }} Validation result.
 */
export function validateProfiles(profiles) {
  const errors = [];
  const seenFields = createSeenFieldMaps();

  if (!Array.isArray(profiles)) {
    errors.push(
      createValidationError({
        code: "invalid-profiles",
        scope: "profiles",
      })
    );

    return {
      valid: false,
      errors,
    };
  }

  if (profiles.length > MAX_PROFILE_COUNT) {
    errors.push(
      createValidationError({
        code: "too-many-profiles",
        scope: "profiles",
        value: profiles.length,
        limit: MAX_PROFILE_COUNT,
        count: profiles.length,
      })
    );
  }

  for (const [profileIndex, profile] of profiles.entries()) {
    if (!isProfileRecord(profile)) {
      errors.push(
        createValidationError({
          code: "invalid-profile",
          scope: "profile",
          profileIndex,
          value: profile,
        })
      );
      continue;
    }

    validateProfileShape(profile, profileIndex, errors);
    collectUniqueProfileFields(profile, profileIndex, seenFields, errors);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Returns enabled profiles that are safe for runtime registration.
 * The whole list is validated before enabled profiles are returned, so disabled
 * profiles intentionally keep participating in duplicate checks.
 *
 * @param {unknown} profiles - Normalized profiles.
 * @returns {object[]} Profiles safe for runtime registration.
 */
export function getValidRuntimeProfiles(profiles) {
  const result = validateProfiles(profiles);

  if (hasGlobalRuntimeError(result.errors)) {
    return [];
  }

  const invalidProfileIds = collectInvalidProfileIds(result.errors);

  return profiles.filter(
    (profile) => isRuntimeProfile(profile) && !invalidProfileIds.has(profile.id)
  );
}

/**
 * Creates per-field maps for duplicate tracking.
 *
 * @returns {Map<string, Map<string, SeenProfile>>} Field names mapped to seen values.
 */
function createSeenFieldMaps() {
  return new Map(UNIQUE_PROFILE_FIELDS.map(({ field }) => [field, new Map()]));
}

/**
 * Validates the profile fields required by preferences and runtime use.
 *
 * @param {object} profile - Profile to validate.
 * @param {number} profileIndex - Zero-based profile row index.
 * @param {ProfileValidationError[]} errors - Mutable errors list.
 * @returns {void}
 */
function validateProfileShape(profile, profileIndex, errors) {
  validateRequiredProfileFields(profile, profileIndex, errors);
  validateEnabledField(profile, profileIndex, errors);
  if (isNonEmptyString(profile.shortcut) && !globalShortcutKey(profile.shortcut)) {
    errors.push(createValidationError({
      code: "unsafe-shortcut",
      scope: "profile",
      field: "shortcut",
      profileIndex,
      profileId: getProfileDiagnosticId(profile),
      value: profile.shortcut,
    }));
  }
}

/**
 * Adds required-field errors.
 *
 * @param {object} profile - Profile to validate.
 * @param {number} profileIndex - Zero-based profile row index.
 * @param {ProfileValidationError[]} errors - Mutable errors list.
 * @returns {void}
 */
function validateRequiredProfileFields(profile, profileIndex, errors) {
  for (const { field, code } of REQUIRED_PROFILE_FIELDS) {
    const value = profile[field];

    if (isNonEmptyString(value)) {
      continue;
    }

    if (typeof value !== "string" && value !== undefined) {
      errors.push(
        createValidationError({
          code: "invalid-field-type",
          scope: "profile",
          field,
          profileIndex,
          profileId: getProfileDiagnosticId(profile),
          value,
        })
      );
      continue;
    }

    errors.push(
      createValidationError({
        code,
        scope: "profile",
        field,
        profileIndex,
        profileId: getProfileDiagnosticId(profile),
      })
    );
  }
}

/**
 * Adds enabled-field type errors.
 *
 * @param {object} profile - Profile to validate.
 * @param {number} profileIndex - Zero-based profile row index.
 * @param {ProfileValidationError[]} errors - Mutable errors list.
 * @returns {void}
 */
function validateEnabledField(profile, profileIndex, errors) {
  if (profile.enabled === undefined || typeof profile.enabled === "boolean") {
    return;
  }

  errors.push(
    createValidationError({
      code: "invalid-enabled",
      scope: "profile",
      field: "enabled",
      profileIndex,
      profileId: getProfileDiagnosticId(profile),
      value: profile.enabled,
    })
  );
}

/**
 * Tracks uniqueness for all duplicate-checked profile fields.
 *
 * @param {object} profile - Profile to inspect.
 * @param {number} profileIndex - Zero-based profile row index.
 * @param {Map<string, Map<string, SeenProfile>>} seenFields - Seen values by field.
 * @param {ProfileValidationError[]} errors - Mutable errors list.
 * @returns {void}
 */
function collectUniqueProfileFields(profile, profileIndex, seenFields, errors) {
  for (const { field, code } of UNIQUE_PROFILE_FIELDS) {
    collectUniqueField(
      profile,
      profileIndex,
      field,
      seenFields.get(field),
      code,
      errors
    );
  }
}

/**
 * Tracks uniqueness for a profile string field.
 *
 * @param {object} profile - Profile to inspect.
 * @param {number} profileIndex - Zero-based profile row index.
 * @param {string} field - Field name.
 * @param {Map<string, SeenProfile>} seen - Map from field value to first profile.
 * @param {string} code - Error code for duplicates.
 * @param {ProfileValidationError[]} errors - Mutable errors list.
 * @returns {void}
 */
function collectUniqueField(profile, profileIndex, field, seen, code, errors) {
  const value = profile[field];

  if (!isNonEmptyString(value)) {
    return;
  }

  const identity = field === "shortcut" ? (globalShortcutKey(value) ?? value) : value;
  if (!seen.has(identity)) {
    seen.set(identity, {
      profileId: getProfileDiagnosticId(profile),
      profileIndex,
    });
    return;
  }

  const otherProfile = seen.get(identity);

  errors.push(
    createValidationError({
      code,
      scope: "profiles",
      field,
      profileIndex,
      profileId: getProfileDiagnosticId(profile),
      otherProfileIndex: otherProfile.profileIndex,
      otherProfileId: otherProfile.profileId,
      value,
    })
  );
}

/**
 * Checks whether any validation error makes the whole runtime list unsafe.
 *
 * @param {ProfileValidationError[]} errors - Validation errors.
 * @returns {boolean} Whether runtime registration should stop entirely.
 */
function hasGlobalRuntimeError(errors) {
  return errors.some(
    (error) =>
      error.code === "too-many-profiles" || error.code === "invalid-profiles"
  );
}

/**
 * Builds the complete invalid runtime profile id set from validation errors.
 *
 * @param {ProfileValidationError[]} errors - Validation errors.
 * @returns {Set<string>} Invalid profile ids.
 */
function collectInvalidProfileIds(errors) {
  const invalidIds = new Set();

  for (const error of errors) {
    addProfileId(invalidIds, error.profileId);
    addProfileId(invalidIds, error.otherProfileId);
  }

  return invalidIds;
}

/**
 * Adds profile ids to a set, preserving the empty id sentinel.
 *
 * @param {Set<string>} profileIds - Profile id set.
 * @param {unknown} profileId - Candidate profile id.
 * @returns {void}
 */
function addProfileId(profileIds, profileId) {
  if (typeof profileId === "string") {
    profileIds.add(profileId);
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
 * Checks whether a profile is safe for runtime registration.
 *
 * @param {unknown} profile - Candidate profile.
 * @returns {boolean} Whether the profile is runtime-safe.
 */
function isRuntimeProfile(profile) {
  return (
    isProfileRecord(profile) &&
    profile.enabled === true &&
    isNonEmptyString(profile.id) &&
    isNonEmptyString(profile.appId) &&
    isNonEmptyString(profile.shortcut)
  );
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
