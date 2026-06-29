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

export const MAX_PROFILE_COUNT = 20;

export const MONITOR_MODES = Object.freeze([
  "selected",
  "current",
  "primary",
  "leftmost",
  "center",
  "rightmost",
]);

export const DEFAULT_PROFILE_WINDOW = Object.freeze({
  verticalSize: 50,
  horizontalSize: 100,
  horizontalAlignment: 2,
  monitorMode: "primary",
  monitorScreen: 0,
  autoHide: true,
  alwaysOnTop: false,
  animationTime: 250,
  skipTaskbar: true,
});

const DEFAULT_PROFILE = Object.freeze({
  id: "",
  appId: "",
  shortcut: "",
  launchArgs: "",
  enabled: true,
  window: DEFAULT_PROFILE_WINDOW,
});

/**
 * Checks whether a value is a plain record suitable for object spreading.
 *
 * @param {unknown} value - Candidate record.
 * @returns {boolean} Whether value is a non-array object.
 */
function isPlainRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Creates a generated profile id.
 *
 * @param {() => number} now - Clock used for deterministic tests.
 * @param {() => number} random - Random source used for deterministic tests.
 * @returns {string} Stable profile id string.
 */
export function createProfileId(now = Date.now, random = Math.random) {
  const suffix = Math.floor(random() * 0x10000)
    .toString(16)
    .padStart(4, "0");

  return `p_${now()}_${suffix}`;
}

/**
 * Creates a normalized profile from overrides.
 *
 * @param {unknown} [overrides] - Profile field overrides.
 * @returns {object} Normalized profile.
 */
export function createDefaultProfile(overrides = {}) {
  const source = isPlainRecord(overrides) ? overrides : {};
  const sourceWindow = isPlainRecord(source.window) ? source.window : {};

  return normalizeProfile({
    ...DEFAULT_PROFILE,
    id: createProfileId(),
    ...source,
    window: {
      ...DEFAULT_PROFILE_WINDOW,
      ...sourceWindow,
    },
  });
}

/**
 * Loads profile JSON from GSettings storage.
 *
 * @param {string} rawJson - Raw JSON string from GSettings.
 * @param {{ warn?: (message: string) => void }} [options] - Diagnostics hooks.
 * @returns {object[]} Normalized profiles.
 */
export function loadProfiles(rawJson, options = {}) {
  if (!rawJson) {
    return [];
  }

  let parsed;

  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    options.warn?.(`Invalid profiles JSON: ${error.message}`);
    return [];
  }

  if (!Array.isArray(parsed)) {
    options.warn?.("Invalid profiles JSON: expected an array");
    return [];
  }

  return parsed.map((profile) => normalizeProfile(profile));
}

/**
 * Serializes profiles for GSettings storage.
 *
 * @param {object[]} profiles - Profiles to serialize.
 * @returns {string} Formatted JSON string.
 */
export function serializeProfiles(profiles) {
  return JSON.stringify(
    profiles.map((profile) => normalizeProfile(profile)),
    null,
    4
  );
}

/**
 * Normalizes a profile without validating required fields.
 *
 * @param {unknown} profile - Profile-like object.
 * @returns {object} Normalized profile.
 */
export function normalizeProfile(profile) {
  const source = isPlainRecord(profile) ? profile : {};
  const sourceWindow = isPlainRecord(source.window) ? source.window : {};

  return {
    ...source,
    id: typeof source.id === "string" ? source.id : "",
    appId: typeof source.appId === "string" ? source.appId : "",
    shortcut: typeof source.shortcut === "string" ? source.shortcut : "",
    launchArgs: typeof source.launchArgs === "string" ? source.launchArgs : "",
    enabled: normalizeProfileEnabled(source),
    window: normalizeWindowConfig(sourceWindow),
  };
}

/**
 * Normalizes the profile enabled field for validation-aware loading.
 *
 * Missing enabled defaults to true for new or older profiles. Explicit stored
 * values are preserved so validateProfiles can report invalid-enabled instead
 * of silently enabling malformed profiles.
 *
 * @param {object} source - Profile record.
 * @returns {unknown} Enabled value for later validation.
 */
function normalizeProfileEnabled(source) {
  if (Object.prototype.hasOwnProperty.call(source, "enabled")) {
    return source.enabled;
  }

  return true;
}

/**
 * Normalizes profile window settings.
 *
 * @param {unknown} windowConfig - Window config-like object.
 * @returns {object} Normalized window config.
 */
export function normalizeWindowConfig(windowConfig) {
  const source = isPlainRecord(windowConfig) ? windowConfig : {};
  const monitorMode = MONITOR_MODES.includes(source.monitorMode)
    ? source.monitorMode
    : DEFAULT_PROFILE_WINDOW.monitorMode;

  return {
    ...DEFAULT_PROFILE_WINDOW,
    ...source,
    verticalSize: normalizeInt(
      source.verticalSize,
      10,
      100,
      DEFAULT_PROFILE_WINDOW.verticalSize
    ),
    horizontalSize: normalizeInt(
      source.horizontalSize,
      30,
      100,
      DEFAULT_PROFILE_WINDOW.horizontalSize
    ),
    horizontalAlignment: normalizeInt(
      source.horizontalAlignment,
      0,
      2,
      DEFAULT_PROFILE_WINDOW.horizontalAlignment
    ),
    monitorMode,
    monitorScreen: normalizeInt(
      source.monitorScreen,
      0,
      100,
      DEFAULT_PROFILE_WINDOW.monitorScreen
    ),
    autoHide: normalizeBoolean(
      source.autoHide,
      DEFAULT_PROFILE_WINDOW.autoHide
    ),
    alwaysOnTop: normalizeBoolean(
      source.alwaysOnTop,
      DEFAULT_PROFILE_WINDOW.alwaysOnTop
    ),
    animationTime: normalizeInt(
      source.animationTime,
      0,
      500,
      DEFAULT_PROFILE_WINDOW.animationTime
    ),
    skipTaskbar: normalizeBoolean(
      source.skipTaskbar,
      DEFAULT_PROFILE_WINDOW.skipTaskbar
    ),
  };
}

/**
 * Normalizes a bounded integer.
 *
 * @param {unknown} value - Candidate value.
 * @param {number} min - Minimum accepted value.
 * @param {number} max - Maximum accepted value.
 * @param {number} fallback - Fallback value.
 * @returns {number} Normalized integer.
 */
function normalizeInt(value, min, max, fallback) {
  if (!Number.isInteger(value)) {
    return fallback;
  }

  if (value < min) {
    return min;
  }

  if (value > max) {
    return max;
  }

  return value;
}

/**
 * Normalizes a boolean.
 *
 * @param {unknown} value - Candidate value.
 * @param {boolean} fallback - Fallback value.
 * @returns {boolean} Normalized boolean.
 */
function normalizeBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}
