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
 * Validates profiles for preferences and runtime use.
 *
 * @param {unknown} profiles - Normalized profile list.
 * @returns {{ valid: boolean, errors: object[] }} Validation result.
 */
export function validateProfiles(profiles) {
  const errors = [];
  const seenFields = createSeenFieldMaps();

  if (!Array.isArray(profiles)) {
    errors.push({
      code: "invalid-profiles",
      profileId: "",
    });

    return {
      valid: false,
      errors,
    };
  }

  if (profiles.length > MAX_PROFILE_COUNT) {
    errors.push({
      code: "too-many-profiles",
      profileId: "",
      value: profiles.length,
    });
  }

  for (const profile of profiles) {
    validateRequiredProfileFields(profile, errors);
    collectUniqueProfileFields(profile, seenFields, errors);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Returns enabled profiles that are safe for runtime registration.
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
 * @param {object[]} errors - Mutable errors list.
 * @returns {void}
 */
function validateRequiredProfileFields(profile, errors) {
  for (const { field, code } of REQUIRED_PROFILE_FIELDS) {
    if (profile[field]) {
      continue;
    }

    errors.push({ code, profileId: profile.id || "" });
  }
}

/**
 * Tracks uniqueness for all duplicate-checked profile fields.
 *
 * @param {object} profile - Profile to inspect.
 * @param {Map<string, Map<string, string>>} seenFields - Seen values by field.
 * @param {object[]} errors - Mutable errors list.
 * @returns {void}
 */
function collectUniqueProfileFields(profile, seenFields, errors) {
  for (const { field, code } of UNIQUE_PROFILE_FIELDS) {
    collectUniqueField(profile, field, seenFields.get(field), code, errors);
  }
}

/**
 * Tracks uniqueness for a profile string field.
 *
 * @param {object} profile - Profile to inspect.
 * @param {string} field - Field name.
 * @param {Map<string, string>} seen - Map from field value to first profile id.
 * @param {string} code - Error code for duplicates.
 * @param {object[]} errors - Mutable errors list.
 * @returns {void}
 */
function collectUniqueField(profile, field, seen, code, errors) {
  const value = profile[field];

  if (!value) {
    return;
  }

  if (!seen.has(value)) {
    seen.set(value, profile.id);
    return;
  }

  errors.push({
    code,
    profileId: profile.id,
    otherProfileId: seen.get(value),
    value,
  });
}

/**
 * Checks whether any validation error makes the whole runtime list unsafe.
 *
 * @param {object[]} errors - Validation errors.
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
 * @param {object[]} errors - Validation errors.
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
