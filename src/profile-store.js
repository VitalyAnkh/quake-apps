export const MAX_PROFILE_COUNT = 20;

export const MONITOR_MODES = Object.freeze([
    'selected',
    'current',
    'primary',
    'leftmost',
    'center',
    'rightmost',
]);

export const DEFAULT_PROFILE_WINDOW = Object.freeze({
    verticalSize: 50,
    horizontalSize: 100,
    horizontalAlignment: 2,
    monitorMode: 'primary',
    monitorScreen: 0,
    autoHide: true,
    alwaysOnTop: false,
    animationTime: 250,
    skipTaskbar: true,
});

const DEFAULT_PROFILE = Object.freeze({
    id: '',
    appId: '',
    shortcut: '',
    launchArgs: '',
    enabled: true,
    window: DEFAULT_PROFILE_WINDOW,
});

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
        .padStart(4, '0');

    return `p_${now()}_${suffix}`;
}

/**
 * Creates a normalized profile from overrides.
 *
 * @param {object} [overrides] - Profile field overrides.
 * @returns {object} Normalized profile.
 */
export function createDefaultProfile(overrides = {}) {
    return normalizeProfile({
        ...DEFAULT_PROFILE,
        id: createProfileId(),
        ...overrides,
        window: {
            ...DEFAULT_PROFILE_WINDOW,
            ...(overrides.window || {}),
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
        options.warn?.('Invalid profiles JSON: expected an array');
        return [];
    }

    return parsed.map(profile => normalizeProfile(profile));
}

/**
 * Serializes profiles for GSettings storage.
 *
 * @param {object[]} profiles - Profiles to serialize.
 * @returns {string} Formatted JSON string.
 */
export function serializeProfiles(profiles) {
    return JSON.stringify(profiles.map(profile => normalizeProfile(profile)), null, 4)
        .replace(/\n {8}(?=")/gu, '\n    ');
}

/**
 * Normalizes a profile without validating required fields.
 *
 * @param {object} profile - Profile-like object.
 * @returns {object} Normalized profile.
 */
export function normalizeProfile(profile) {
    const source = profile && typeof profile === 'object' ? profile : {};
    const sourceWindow = source.window && typeof source.window === 'object'
        ? source.window
        : {};

    return {
        ...source,
        id: typeof source.id === 'string' ? source.id : '',
        appId: typeof source.appId === 'string' ? source.appId : '',
        shortcut: typeof source.shortcut === 'string' ? source.shortcut : '',
        launchArgs: typeof source.launchArgs === 'string' ? source.launchArgs : '',
        enabled: typeof source.enabled === 'boolean' ? source.enabled : true,
        window: normalizeWindowConfig(sourceWindow),
    };
}

/**
 * Normalizes profile window settings.
 *
 * @param {object} windowConfig - Window config-like object.
 * @returns {object} Normalized window config.
 */
export function normalizeWindowConfig(windowConfig) {
    const monitorMode = MONITOR_MODES.includes(windowConfig.monitorMode)
        ? windowConfig.monitorMode
        : DEFAULT_PROFILE_WINDOW.monitorMode;

    return {
        ...DEFAULT_PROFILE_WINDOW,
        ...windowConfig,
        verticalSize: normalizeInt(
            windowConfig.verticalSize,
            10,
            100,
            DEFAULT_PROFILE_WINDOW.verticalSize
        ),
        horizontalSize: normalizeInt(
            windowConfig.horizontalSize,
            30,
            100,
            DEFAULT_PROFILE_WINDOW.horizontalSize
        ),
        horizontalAlignment: normalizeInt(
            windowConfig.horizontalAlignment,
            0,
            2,
            DEFAULT_PROFILE_WINDOW.horizontalAlignment
        ),
        monitorMode,
        monitorScreen: normalizeInt(
            windowConfig.monitorScreen,
            0,
            100,
            DEFAULT_PROFILE_WINDOW.monitorScreen
        ),
        autoHide: normalizeBoolean(windowConfig.autoHide, DEFAULT_PROFILE_WINDOW.autoHide),
        alwaysOnTop: normalizeBoolean(
            windowConfig.alwaysOnTop,
            DEFAULT_PROFILE_WINDOW.alwaysOnTop
        ),
        animationTime: normalizeInt(
            windowConfig.animationTime,
            0,
            500,
            DEFAULT_PROFILE_WINDOW.animationTime
        ),
        skipTaskbar: normalizeBoolean(windowConfig.skipTaskbar, DEFAULT_PROFILE_WINDOW.skipTaskbar),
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
    return typeof value === 'boolean' ? value : fallback;
}
