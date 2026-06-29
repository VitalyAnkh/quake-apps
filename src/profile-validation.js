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
    validateRequiredProfileFields(profile, profileIndex, errors);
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
    (profile) => profile.enabled && !invalidProfileIds.has(profile.id)
  );
}

/**
 * Creates per-field maps for duplicate tracking.
 *
 * @returns {Map<string, Map<string, string>>} Field names mapped to seen values.
 */
function createSeenFieldMaps() {
  return new Map(UNIQUE_PROFILE_FIELDS.map(({ field }) => [field, new Map()]));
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
    if (profile[field]) {
      continue;
    }

    errors.push(
      createValidationError({
        code,
        scope: "profile",
        field,
        profileIndex,
        profileId: profile.id || "",
      })
    );
  }
}

/**
 * Tracks uniqueness for all duplicate-checked profile fields.
 *
 * @param {object} profile - Profile to inspect.
 * @param {number} profileIndex - Zero-based profile row index.
 * @param {Map<string, Map<string, object>>} seenFields - Seen values by field.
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
 * @param {Map<string, object>} seen - Map from field value to first profile.
 * @param {string} code - Error code for duplicates.
 * @param {ProfileValidationError[]} errors - Mutable errors list.
 * @returns {void}
 */
function collectUniqueField(profile, profileIndex, field, seen, code, errors) {
  const value = profile[field];

  if (!value) {
    return;
  }

  if (!seen.has(value)) {
    seen.set(value, {
      profileId: profile.id,
      profileIndex,
    });
    return;
  }

  const otherProfile = seen.get(value);

  errors.push(
    createValidationError({
      code,
      scope: "profiles",
      field,
      profileIndex,
      profileId: profile.id,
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
