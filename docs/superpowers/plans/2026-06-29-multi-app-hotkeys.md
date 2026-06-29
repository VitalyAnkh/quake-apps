# Multi-App Hotkeys Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build profile-driven multi-app hotkeys so users can configure arbitrary desktop apps, per-app shortcuts, per-profile window behavior, and advanced launch arguments.

**Architecture:** Add a JSON-string `profiles` settings collection as the source of truth plus fixed internal shortcut slot keys required by GNOME keybinding APIs. Add pure profile modules first, covered by Node's built-in `node:test`. Then refactor runtime orchestration so `extension.js` mirrors profile shortcuts into slots, registers one keybinding per enabled profile, and manages `Map<profileId, QuakeMode>`, while `QuakeMode` consumes normalized profile config instead of global settings. Finish with a profiles-first preferences UI, docs updates, and full static/build/manual verification.

**Tech Stack:** GJS ES modules, GNOME Shell 45-50 APIs, GTK4/Adwaita preferences, GSettings schemas, Node >=22 `node:test`, ESLint, GLib schema compilation.

---

## Scope Check

This is one feature with several dependent slices. It should stay one implementation plan because runtime, preferences, storage, and tests must agree on the same profile schema. The plan sequences pure/testable modules first so each later UI/runtime slice has a stable contract.

## File Structure

Create:

- `src/profile-store.js` — pure profile defaults, JSON parsing, normalization, serialization, and stable profile creation.
- `src/profile-validation.js` — pure validation for required fields, duplicate IDs, duplicate apps, duplicate shortcuts, and runtime-valid profile filtering.
- `src/profile-diff.js` — pure diff between old/new validated profile maps; drives keybinding registration, removal, rebind, destroy, and live window updates.
- `src/launch-command.js` — pure desktop `Exec` cleanup and launch-argument appending.
- `src/shell-patch-coordinator.js` — GNOME Shell runtime coordinator that owns the global `_shouldAnimateActor` patch once per extension enable.
- `src/prefs-profile-dialog.js` — GTK/Adwaita profile editor dialog, application chooser, and shortcut capture helpers.
- `test/profile-store.test.js` — Node tests for profile loading/defaulting/serialization.
- `test/profile-validation.test.js` — Node tests for validation rules.
- `test/profile-diff.test.js` — Node tests for diff actions.
- `test/launch-command.test.js` — Node tests for command cleanup and argument appending.

Modify:

- `package.json` — add `test` and `check` scripts.
- `Makefile` — include new JS modules in `gnome-extensions pack` extra sources.
- `src/schemas/org.gnome.shell.extensions.quake-terminal.gschema.xml` — add `profiles` string key with default `[]` and `profile-shortcut-0` through `profile-shortcut-19` internal `as` keys; keep legacy keys.
- `src/extension.js` — replace single-keybinding orchestration with profile orchestration.
- `src/quake-mode.js` — consume profile config, profile actor names, launch-command helper, and patch coordinator.
- `src/prefs.js` — replace single-app UI with profiles-first page and delegate dialogs to `prefs-profile-dialog.js`.
- `README.md` — update product copy and basic usage.
- `src/po/POTFILES.in` — include new preferences dialog source if strings are extracted from it.

Do not modify implementation code before Task 1 starts. Keep `docs/superpowers/specs/2026-06-29-multi-app-hotkeys-design.md` as the source of truth for scope decisions.

---

### Task 1: Add Node test runner and profile storage primitives

**Files:**
- Modify: `package.json`
- Create: `src/profile-store.js`
- Create: `test/profile-store.test.js`

- [ ] **Step 1: Write failing profile-store tests**

Create `test/profile-store.test.js`:

```js
/* eslint jsdoc/require-jsdoc: off */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DEFAULT_PROFILE_WINDOW,
    createDefaultProfile,
    loadProfiles,
    serializeProfiles,
} from '../src/profile-store.js';

describe('profile-store', () => {
    it('returns an empty list and diagnostic for invalid JSON', () => {
        const diagnostics = [];
        const profiles = loadProfiles('{not json', {
            warn: message => diagnostics.push(message),
        });

        assert.deepEqual(profiles, []);
        assert.equal(diagnostics.length, 1);
        assert.match(diagnostics[0], /Invalid profiles JSON/);
    });

    it('normalizes missing optional fields with defaults', () => {
        const profiles = loadProfiles(
            JSON.stringify([
                {
                    id: 'p_1',
                    appId: 'org.gnome.Nautilus.desktop',
                    shortcut: '<Super>n',
                },
            ])
        );

        assert.equal(profiles.length, 1);
        assert.equal(profiles[0].id, 'p_1');
        assert.equal(profiles[0].appId, 'org.gnome.Nautilus.desktop');
        assert.equal(profiles[0].shortcut, '<Super>n');
        assert.equal(profiles[0].launchArgs, '');
        assert.equal(profiles[0].enabled, true);
        assert.deepEqual(profiles[0].window, DEFAULT_PROFILE_WINDOW);
    });

    it('preserves stable ids and known future fields during normalization', () => {
        const profiles = loadProfiles(
            JSON.stringify([
                {
                    id: 'p_keep',
                    appId: 'org.example.App.desktop',
                    shortcut: '<Super>a',
                    customFutureField: 'kept',
                    window: {
                        verticalSize: 60,
                        monitorMode: 'current',
                    },
                },
            ])
        );

        assert.equal(profiles[0].id, 'p_keep');
        assert.equal(profiles[0].customFutureField, 'kept');
        assert.equal(profiles[0].window.verticalSize, 60);
        assert.equal(profiles[0].window.monitorMode, 'current');
        assert.equal(profiles[0].window.horizontalSize, 100);
    });

    it('serializes normalized profiles as formatted JSON', () => {
        const profile = createDefaultProfile({
            id: 'p_roundtrip',
            appId: 'org.example.App.desktop',
            shortcut: '<Super>r',
        });
        const raw = serializeProfiles([profile]);
        const profiles = loadProfiles(raw);

        assert.match(raw, /\n {4}"id": "p_roundtrip"/);
        assert.deepEqual(profiles, [profile]);
    });
});
```

- [ ] **Step 2: Run the failing test**

Run:

```bash
node --test test/profile-store.test.js
```

Expected: fails with `Cannot find module` for `src/profile-store.js`.

- [ ] **Step 3: Add `src/profile-store.js`**

Create `src/profile-store.js`:

```js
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
    return JSON.stringify(profiles.map(profile => normalizeProfile(profile)), null, 4);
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
        verticalSize: normalizeInt(windowConfig.verticalSize, 10, 100, DEFAULT_PROFILE_WINDOW.verticalSize),
        horizontalSize: normalizeInt(windowConfig.horizontalSize, 30, 100, DEFAULT_PROFILE_WINDOW.horizontalSize),
        horizontalAlignment: normalizeInt(windowConfig.horizontalAlignment, 0, 2, DEFAULT_PROFILE_WINDOW.horizontalAlignment),
        monitorMode,
        monitorScreen: normalizeInt(windowConfig.monitorScreen, 0, 100, DEFAULT_PROFILE_WINDOW.monitorScreen),
        autoHide: normalizeBoolean(windowConfig.autoHide, DEFAULT_PROFILE_WINDOW.autoHide),
        alwaysOnTop: normalizeBoolean(windowConfig.alwaysOnTop, DEFAULT_PROFILE_WINDOW.alwaysOnTop),
        animationTime: normalizeInt(windowConfig.animationTime, 0, 500, DEFAULT_PROFILE_WINDOW.animationTime),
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
```

- [ ] **Step 4: Add package scripts**

Modify `package.json` by adding the `scripts` block before `devDependencies`:

```json
  "scripts": {
    "test": "node --test",
    "check": "npm test && npx eslint . && make compile"
  },
```

- [ ] **Step 5: Run the profile-store tests and lint**

Run:

```bash
npm test -- test/profile-store.test.js
npx eslint src/profile-store.js test/profile-store.test.js
```

Expected: both commands pass.

- [ ] **Step 6: Commit Task 1**

```bash
git add package.json src/profile-store.js test/profile-store.test.js
git commit -m "Establish tested profile storage primitives" -m "Add pure profile JSON loading and normalization before touching GNOME runtime code.\n\nConstraint: multi-app profiles must be shared by extension and preferences through GSettings\nRejected: direct GVariant tuple parsing in runtime code | harder to test and evolve safely\nConfidence: high\nScope-risk: narrow\nDirective: Keep profile schema changes going through profile-store helpers\nTested: npm test -- test/profile-store.test.js; npx eslint src/profile-store.js test/profile-store.test.js\nNot-tested: GNOME runtime integration"
```

---

### Task 2: Add profile validation rules

**Files:**
- Create: `src/profile-validation.js`
- Create: `test/profile-validation.test.js`

- [ ] **Step 1: Write failing validation tests**

Create `test/profile-validation.test.js`:

```js
/* eslint jsdoc/require-jsdoc: off */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDefaultProfile } from '../src/profile-store.js';
import { getValidRuntimeProfiles, validateProfiles } from '../src/profile-validation.js';

describe('profile-validation', () => {
    it('reports missing app and shortcut', () => {
        const result = validateProfiles([
            createDefaultProfile({
                id: 'p_missing',
                appId: '',
                shortcut: '',
            }),
        ]);

        assert.equal(result.valid, false);
        assert.deepEqual(result.errors.map(error => error.code), [
            'missing-app',
            'missing-shortcut',
        ]);
    });

    it('rejects duplicate profile ids', () => {
        const result = validateProfiles([
            createDefaultProfile({ id: 'p_same', appId: 'a.desktop', shortcut: '<Super>a' }),
            createDefaultProfile({ id: 'p_same', appId: 'b.desktop', shortcut: '<Super>b' }),
        ]);

        assert.equal(result.valid, false);
        assert.equal(result.errors[0].code, 'duplicate-id');
        assert.equal(result.errors[0].profileId, 'p_same');
    });

    it('rejects duplicate apps in version 1', () => {
        const result = validateProfiles([
            createDefaultProfile({ id: 'p_1', appId: 'a.desktop', shortcut: '<Super>a' }),
            createDefaultProfile({ id: 'p_2', appId: 'a.desktop', shortcut: '<Super>b' }),
        ]);

        assert.equal(result.valid, false);
        assert.equal(result.errors[0].code, 'duplicate-app');
        assert.equal(result.errors[0].value, 'a.desktop');
    });

    it('rejects duplicate shortcuts', () => {
        const result = validateProfiles([
            createDefaultProfile({ id: 'p_1', appId: 'a.desktop', shortcut: '<Super>a' }),
            createDefaultProfile({ id: 'p_2', appId: 'b.desktop', shortcut: '<Super>a' }),
        ]);

        assert.equal(result.valid, false);
        assert.equal(result.errors[0].code, 'duplicate-shortcut');
        assert.equal(result.errors[0].value, '<Super>a');
    });

    it('rejects more profiles than available shortcut slots', () => {
        const profiles = Array.from({ length: 21 }, (unusedValue, index) => createDefaultProfile({
            id: `p_${index}`,
            appId: `app-${index}.desktop`,
            shortcut: `<Super>${index}`,
        }));
        const result = validateProfiles(profiles);

        assert.equal(result.valid, false);
        assert.equal(result.errors[0].code, 'too-many-profiles');
        assert.equal(result.errors[0].value, 21);
    });

    it('returns only enabled valid runtime profiles', () => {
        const profiles = [
            createDefaultProfile({ id: 'p_1', appId: 'a.desktop', shortcut: '<Super>a' }),
            createDefaultProfile({ id: 'p_2', appId: 'b.desktop', shortcut: '<Super>b', enabled: false }),
            createDefaultProfile({ id: 'p_3', appId: '', shortcut: '<Super>c' }),
        ];

        assert.deepEqual(getValidRuntimeProfiles(profiles).map(profile => profile.id), ['p_1']);
    });
});
```

- [ ] **Step 2: Run the failing validation test**

```bash
node --test test/profile-validation.test.js
```

Expected: fails with `Cannot find module` for `src/profile-validation.js`.

- [ ] **Step 3: Add `src/profile-validation.js`**

Create `src/profile-validation.js`:

```js
import { MAX_PROFILE_COUNT } from './profile-store.js';

/**
 * Validates profiles for preferences and runtime use.
 *
 * @param {object[]} profiles - Normalized profile list.
 * @returns {{ valid: boolean, errors: object[] }} Validation result.
 */
export function validateProfiles(profiles) {
    const errors = [];
    const ids = new Map();
    const appIds = new Map();
    const shortcuts = new Map();

    if (profiles.length > MAX_PROFILE_COUNT) {
        errors.push({
            code: 'too-many-profiles',
            profileId: '',
            value: profiles.length,
        });
    }

    for (const profile of profiles) {
        validateRequiredProfileFields(profile, errors);
        collectUniqueField(profile, 'id', ids, 'duplicate-id', errors);
        collectUniqueField(profile, 'appId', appIds, 'duplicate-app', errors);
        collectUniqueField(profile, 'shortcut', shortcuts, 'duplicate-shortcut', errors);
    }

    return {
        valid: errors.length === 0,
        errors,
    };
}

/**
 * Returns enabled profiles that are valid in isolation and not part of a duplicate set.
 *
 * @param {object[]} profiles - Normalized profiles.
 * @returns {object[]} Profiles safe for runtime registration.
 */
export function getValidRuntimeProfiles(profiles) {
    const invalidIds = new Set(validateProfiles(profiles).errors.map(error => error.profileId));

    return profiles.filter(profile => profile.enabled && !invalidIds.has(profile.id));
}

/**
 * Adds required-field errors.
 *
 * @param {object} profile - Profile to validate.
 * @param {object[]} errors - Mutable errors list.
 * @returns {void}
 */
function validateRequiredProfileFields(profile, errors) {
    if (!profile.id) {
        errors.push({ code: 'missing-id', profileId: profile.id || '' });
    }

    if (!profile.appId) {
        errors.push({ code: 'missing-app', profileId: profile.id || '' });
    }

    if (!profile.shortcut) {
        errors.push({ code: 'missing-shortcut', profileId: profile.id || '' });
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
```

- [ ] **Step 4: Run validation tests and lint**

```bash
npm test -- test/profile-validation.test.js
npx eslint src/profile-validation.js test/profile-validation.test.js
```

Expected: both commands pass.

- [ ] **Step 5: Commit Task 2**

```bash
git add src/profile-validation.js test/profile-validation.test.js
git commit -m "Lock profile validation rules with tests" -m "Prevent invalid or ambiguous profiles before runtime keybinding registration.\n\nConstraint: version 1 disallows duplicate app profiles while preserving profile IDs for future expansion\nRejected: relying only on preferences validation | runtime must defend against damaged GSettings values\nConfidence: high\nScope-risk: narrow\nDirective: Keep duplicate app and shortcut checks centralized in profile-validation\nTested: npm test -- test/profile-validation.test.js; npx eslint src/profile-validation.js test/profile-validation.test.js\nNot-tested: GTK preferences save flow"
```

---

### Task 3: Add profile diff actions

**Files:**
- Create: `src/profile-diff.js`
- Create: `test/profile-diff.test.js`

- [ ] **Step 1: Write failing diff tests**

Create `test/profile-diff.test.js`:

```js
/* eslint jsdoc/require-jsdoc: off */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDefaultProfile } from '../src/profile-store.js';
import { diffProfiles } from '../src/profile-diff.js';

const baseProfile = createDefaultProfile({
    id: 'p_1',
    appId: 'a.desktop',
    shortcut: '<Super>a',
});

describe('profile-diff', () => {
    it('registers a new profile', () => {
        assert.deepEqual(diffProfiles([], [baseProfile]), [
            { type: 'register', profileId: 'p_1' },
        ]);
    });

    it('unregisters and destroys a deleted profile', () => {
        assert.deepEqual(diffProfiles([baseProfile], []), [
            { type: 'unregister', profileId: 'p_1' },
            { type: 'destroy', profileId: 'p_1' },
        ]);
    });

    it('rebinds when shortcut changes', () => {
        const next = { ...baseProfile, shortcut: '<Super>b' };

        assert.deepEqual(diffProfiles([baseProfile], [next]), [
            { type: 'rebind', profileId: 'p_1' },
        ]);
    });

    it('destroys when app changes', () => {
        const next = { ...baseProfile, appId: 'b.desktop' };

        assert.deepEqual(diffProfiles([baseProfile], [next]), [
            { type: 'destroy', profileId: 'p_1' },
        ]);
    });

    it('destroys when launch args change', () => {
        const next = { ...baseProfile, launchArgs: '--new-window' };

        assert.deepEqual(diffProfiles([baseProfile], [next]), [
            { type: 'destroy', profileId: 'p_1' },
        ]);
    });

    it('applies live window update when only window settings change', () => {
        const next = {
            ...baseProfile,
            window: {
                ...baseProfile.window,
                verticalSize: 70,
            },
        };

        assert.deepEqual(diffProfiles([baseProfile], [next]), [
            { type: 'apply-window-update', profileId: 'p_1' },
        ]);
    });

    it('removes disabled profiles and registers re-enabled profiles', () => {
        const disabled = { ...baseProfile, enabled: false };

        assert.deepEqual(diffProfiles([baseProfile], [disabled]), [
            { type: 'unregister', profileId: 'p_1' },
            { type: 'destroy', profileId: 'p_1' },
        ]);
        assert.deepEqual(diffProfiles([disabled], [baseProfile]), [
            { type: 'register', profileId: 'p_1' },
        ]);
    });
});
```

- [ ] **Step 2: Run the failing diff test**

```bash
node --test test/profile-diff.test.js
```

Expected: fails with `Cannot find module` for `src/profile-diff.js`.

- [ ] **Step 3: Add `src/profile-diff.js`**

Create `src/profile-diff.js`:

```js
/**
 * Computes orchestration actions required to move from old profiles to new profiles.
 *
 * @param {object[]} previousProfiles - Previous normalized profiles.
 * @param {object[]} nextProfiles - Next normalized profiles.
 * @returns {object[]} Ordered orchestration actions.
 */
export function diffProfiles(previousProfiles, nextProfiles) {
    const previousById = toMap(previousProfiles);
    const nextById = toMap(nextProfiles);
    const actions = [];

    for (const previousProfile of previousProfiles) {
        const nextProfile = nextById.get(previousProfile.id);

        if (!nextProfile) {
            actions.push({ type: 'unregister', profileId: previousProfile.id });
            actions.push({ type: 'destroy', profileId: previousProfile.id });
            continue;
        }

        if (previousProfile.enabled && !nextProfile.enabled) {
            actions.push({ type: 'unregister', profileId: previousProfile.id });
            actions.push({ type: 'destroy', profileId: previousProfile.id });
            continue;
        }

        if (!previousProfile.enabled && nextProfile.enabled) {
            actions.push({ type: 'register', profileId: nextProfile.id });
            continue;
        }

        if (!nextProfile.enabled) {
            continue;
        }

        if (previousProfile.shortcut !== nextProfile.shortcut) {
            actions.push({ type: 'rebind', profileId: nextProfile.id });
            continue;
        }

        if (
            previousProfile.appId !== nextProfile.appId ||
            previousProfile.launchArgs !== nextProfile.launchArgs
        ) {
            actions.push({ type: 'destroy', profileId: nextProfile.id });
            continue;
        }

        if (JSON.stringify(previousProfile.window) !== JSON.stringify(nextProfile.window)) {
            actions.push({ type: 'apply-window-update', profileId: nextProfile.id });
        }
    }

    for (const nextProfile of nextProfiles) {
        if (!previousById.has(nextProfile.id) && nextProfile.enabled) {
            actions.push({ type: 'register', profileId: nextProfile.id });
        }
    }

    return actions;
}

/**
 * Converts profiles to a map by id.
 *
 * @param {object[]} profiles - Profiles to index.
 * @returns {Map<string, object>} Profile map.
 */
function toMap(profiles) {
    return new Map(profiles.map(profile => [profile.id, profile]));
}
```

- [ ] **Step 4: Run diff tests and lint**

```bash
npm test -- test/profile-diff.test.js
npx eslint src/profile-diff.js test/profile-diff.test.js
```

Expected: both commands pass.

- [ ] **Step 5: Commit Task 3**

```bash
git add src/profile-diff.js test/profile-diff.test.js
git commit -m "Define profile orchestration diff actions" -m "Make profile setting changes explicit before wiring runtime keybindings.\n\nConstraint: profile reloads must not unnecessarily destroy unrelated app windows\nRejected: always rebuild every profile | simpler but worse user experience and harder to reason about\nConfidence: high\nScope-risk: narrow\nDirective: Route changed::profiles handling through diffProfiles\nTested: npm test -- test/profile-diff.test.js; npx eslint src/profile-diff.js test/profile-diff.test.js\nNot-tested: Main.wm keybinding integration"
```

---

### Task 4: Extract launch command pure logic

**Files:**
- Create: `src/launch-command.js`
- Create: `test/launch-command.test.js`
- Modify later in Task 6: `src/quake-mode.js`

- [ ] **Step 1: Write failing launch-command tests**

Create `test/launch-command.test.js`:

```js
/* eslint jsdoc/require-jsdoc: off */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLaunchCommand, cleanDesktopFileExec } from '../src/launch-command.js';

describe('launch-command', () => {
    it('removes desktop file field codes while preserving literal percent signs', () => {
        assert.equal(
            cleanDesktopFileExec('alacritty --title %c --working-directory %f --percent %%'),
            'alacritty --title --working-directory --percent %'
        );
    });

    it('trims collapsed whitespace after field code cleanup', () => {
        assert.equal(cleanDesktopFileExec('app    %U    --flag'), 'app --flag');
    });

    it('appends launch args after cleaning Exec', () => {
        assert.equal(
            buildLaunchCommand('alacritty %U', '-o font.size=18'),
            'alacritty -o font.size=18'
        );
    });

    it('does not add trailing whitespace when launch args are empty', () => {
        assert.equal(buildLaunchCommand('org.example.App %u', ''), 'org.example.App');
    });
});
```

- [ ] **Step 2: Run the failing launch-command test**

```bash
node --test test/launch-command.test.js
```

Expected: fails with `Cannot find module` for `src/launch-command.js`.

- [ ] **Step 3: Add `src/launch-command.js`**

Create `src/launch-command.js`:

```js
/**
 * Cleans a desktop file Exec command for launch without file/url placeholders.
 *
 * @param {string} exec - Desktop file Exec field.
 * @returns {string} Cleaned command string.
 */
export function cleanDesktopFileExec(exec) {
    if (!exec) {
        return '';
    }

    const tempReplacement = '___PERCENT_SENTINEL___';
    let cleaned = exec.replace(/%%/g, tempReplacement);

    cleaned = cleaned.replace(/%[fFuUdDnNickv]/g, '');
    cleaned = cleaned.replace(new RegExp(tempReplacement, 'g'), '%');

    return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Builds a full launch command from desktop Exec and profile launch args.
 *
 * @param {string} exec - Desktop file Exec field.
 * @param {string} launchArgs - Profile launch arguments.
 * @returns {string} Full command string.
 */
export function buildLaunchCommand(exec, launchArgs) {
    return [cleanDesktopFileExec(exec), launchArgs]
        .map(part => part.trim())
        .filter(part => part.length > 0)
        .join(' ');
}
```

- [ ] **Step 4: Run launch-command tests and lint**

```bash
npm test -- test/launch-command.test.js
npx eslint src/launch-command.js test/launch-command.test.js
```

Expected: both commands pass.

- [ ] **Step 5: Commit Task 4**

```bash
git add src/launch-command.js test/launch-command.test.js
git commit -m "Extract tested launch command cleanup" -m "Move desktop Exec cleanup into pure code before profile launch args depend on it.\n\nConstraint: arbitrary app profiles still need the existing custom launch argument behavior\nRejected: leaving command cleanup buried in QuakeMode | impossible to unit test under Node\nConfidence: high\nScope-risk: narrow\nDirective: Use buildLaunchCommand when spawning profile apps\nTested: npm test -- test/launch-command.test.js; npx eslint src/launch-command.js test/launch-command.test.js\nNot-tested: GLib.shell_parse_argv runtime parsing"
```

---

### Task 5: Add schema key and packaging entries

**Files:**
- Modify: `src/schemas/org.gnome.shell.extensions.quake-terminal.gschema.xml`
- Modify: `Makefile`

- [ ] **Step 1: Add `profiles` schema key**

Modify `src/schemas/org.gnome.shell.extensions.quake-terminal.gschema.xml` before `launch-args-map` or after it. Keep all legacy keys intact. Insert the `profiles` key and 20 internal shortcut slots. The slots are required because Mutter documents that `add_keybinding()` reads a string-array key named by the binding from the supplied GSettings schema.

```xml
    <key name="profiles" type="s">
      <default>'[]'</default>
      <summary>Application profiles</summary>
      <description>JSON encoded list of app profiles with shortcuts and window behavior settings</description>
    </key>
    <key name="profile-shortcut-0" type="as"><default>[]</default><summary>Profile shortcut slot 0</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-1" type="as"><default>[]</default><summary>Profile shortcut slot 1</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-2" type="as"><default>[]</default><summary>Profile shortcut slot 2</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-3" type="as"><default>[]</default><summary>Profile shortcut slot 3</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-4" type="as"><default>[]</default><summary>Profile shortcut slot 4</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-5" type="as"><default>[]</default><summary>Profile shortcut slot 5</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-6" type="as"><default>[]</default><summary>Profile shortcut slot 6</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-7" type="as"><default>[]</default><summary>Profile shortcut slot 7</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-8" type="as"><default>[]</default><summary>Profile shortcut slot 8</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-9" type="as"><default>[]</default><summary>Profile shortcut slot 9</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-10" type="as"><default>[]</default><summary>Profile shortcut slot 10</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-11" type="as"><default>[]</default><summary>Profile shortcut slot 11</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-12" type="as"><default>[]</default><summary>Profile shortcut slot 12</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-13" type="as"><default>[]</default><summary>Profile shortcut slot 13</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-14" type="as"><default>[]</default><summary>Profile shortcut slot 14</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-15" type="as"><default>[]</default><summary>Profile shortcut slot 15</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-16" type="as"><default>[]</default><summary>Profile shortcut slot 16</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-17" type="as"><default>[]</default><summary>Profile shortcut slot 17</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-18" type="as"><default>[]</default><summary>Profile shortcut slot 18</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
    <key name="profile-shortcut-19" type="as"><default>[]</default><summary>Profile shortcut slot 19</summary><description>Internal keybinding slot mirrored from profiles JSON</description></key>
```

- [ ] **Step 2: Update packaging extra sources**

Modify the `pack` rule in `Makefile` so every new runtime/preferences helper is included. Replace the current `gnome-extensions pack` line with:

```make
	@gnome-extensions pack --podir=po --extra-source='quake-mode.js' --extra-source='profile-store.js' --extra-source='profile-validation.js' --extra-source='profile-diff.js' --extra-source='launch-command.js' --extra-source='shell-patch-coordinator.js' --extra-source='prefs-profile-dialog.js' src
```

- [ ] **Step 3: Compile schema and package**

```bash
make compile
make pack
```

Expected:

- `make compile` prints `Compiled schemas`.
- `make pack` creates `quake-terminal@diegodario88.github.io.shell-extension.zip`.

- [ ] **Step 4: Commit Task 5**

```bash
git add Makefile src/schemas/org.gnome.shell.extensions.quake-terminal.gschema.xml src/schemas/gschemas.compiled quake-terminal@diegodario88.github.io.shell-extension.zip
git commit -m "Add profile storage schema and package sources" -m "Make the approved profile collection available to extension and preferences code.\n\nConstraint: legacy keys remain for rollback but new runtime reads profiles\nRejected: deleting terminal-id and terminal-shortcut now | unnecessary compatibility risk\nConfidence: high\nScope-risk: narrow\nDirective: Keep future helper modules listed in the extension package\nTested: make compile; make pack\nNot-tested: runtime profile loading"
```

If the packed zip is normally ignored or not committed in this repository, omit it from `git add` after checking `git status --ignored` and commit only source/schema artifacts.

---

### Task 6: Add global shell patch coordinator

**Files:**
- Create: `src/shell-patch-coordinator.js`

- [ ] **Step 1: Create the coordinator module**

Create `src/shell-patch-coordinator.js`:

```js
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * Owns the global close-animation patch for all quake profile actors.
 */
export class ShellPatchCoordinator {
    /**
     * Creates the coordinator.
     */
    constructor() {
        this._originalShouldAnimateActor = null;
        this._actors = new Set();
    }

    /**
     * Installs the global patch once.
     *
     * @returns {void}
     */
    install() {
        if (this._originalShouldAnimateActor) {
            return;
        }

        this._originalShouldAnimateActor = Main.wm._shouldAnimateActor;
        const coordinator = this;

        Main.wm._shouldAnimateActor = function (actor, types) {
            return coordinator._shouldAnimateActor(this, actor, types);
        };
    }

    /**
     * Restores the original shell function.
     *
     * @returns {void}
     */
    uninstall() {
        if (!this._originalShouldAnimateActor) {
            return;
        }

        Main.wm._shouldAnimateActor = this._originalShouldAnimateActor;
        this._originalShouldAnimateActor = null;
        this._actors.clear();
    }

    /**
     * Registers an actor as quake-managed.
     *
     * @param {Meta.WindowActor} actor - Managed actor.
     * @returns {void}
     */
    registerActor(actor) {
        if (actor) {
            this._actors.add(actor);
        }
    }

    /**
     * Removes an actor from quake management.
     *
     * @param {Meta.WindowActor} actor - Managed actor.
     * @returns {void}
     */
    unregisterActor(actor) {
        if (actor) {
            this._actors.delete(actor);
        }
    }

    /**
     * Runs custom close animation only for managed quake actors.
     *
     * @param {object} shellWindowManager - Original `this` for Main.wm.
     * @param {Meta.WindowActor & { ease: Function }} actor - Actor under evaluation.
     * @param {unknown} types - Animation types passed by GNOME Shell.
     * @returns {boolean} Whether Shell should animate actor.
     */
    _shouldAnimateActor(shellWindowManager, actor, types) {
        const stack = new Error().stack;
        const forClosing = stack.includes('_destroyWindow@');

        if (!forClosing || !this._actors.has(actor)) {
            return this._originalShouldAnimateActor.apply(shellWindowManager, [actor, types]);
        }

        const originalActorEase = actor.ease;

        actor.ease = function () {
            actor.ease = originalActorEase;
            originalActorEase.call(actor, {
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                translation_y: actor.height * -1,
                duration: 250,
                onComplete: () => {
                    Main.wm._destroyWindowDone(Main.wm._shellwm, actor);
                },
            });
        };

        return true;
    }
}
```

- [ ] **Step 2: Run lint for the coordinator**

```bash
npx eslint src/shell-patch-coordinator.js
```

Expected: passes. If ESLint reports `Meta` as undefined in JSDoc type, add `Meta: 'readonly'` to `eslint.config.js` globals or change the JSDoc type to `object`. Prefer adding `Meta` to globals because existing source already uses Meta types.

- [ ] **Step 3: Commit Task 6**

```bash
git add src/shell-patch-coordinator.js eslint.config.js
git commit -m "Centralize shell close-animation patching" -m "Prevent multiple QuakeMode instances from racing over Main.wm._shouldAnimateActor.\n\nConstraint: multi-profile runtime may have several live quake actors\nRejected: patching per QuakeMode instance | unsafe restore order with multiple windows\nConfidence: medium\nScope-risk: moderate\nDirective: Install the coordinator once on extension enable and uninstall once on disable\nTested: npx eslint src/shell-patch-coordinator.js\nNot-tested: live GNOME close animation"
```

---

### Task 7: Refactor QuakeMode for profile config

**Files:**
- Modify: `src/quake-mode.js`
- Modify: `src/shell-patch-coordinator.js` if Task 7 needs per-actor duration support

- [ ] **Step 1: Import launch helper and change constructor signature**

In `src/quake-mode.js`, add:

```js
import { buildLaunchCommand } from './launch-command.js';
```

Change the constructor JSDoc and signature from:

```js
constructor(terminal, settings) {
```

to:

```js
/**
 * Creates a new QuakeMode instance.
 *
 * @param {Shell.App} terminal - Application instance.
 * @param {object} profile - Normalized profile config.
 * @param {ShellPatchCoordinator} patchCoordinator - Global shell patch coordinator.
 */
constructor(terminal, profile, patchCoordinator) {
```

Set instance fields:

```js
this._terminal = terminal;
this._profile = profile;
this._patchCoordinator = patchCoordinator;
this._actorName = `quake-terminal-${profile.id}`;
this._internalState = QuakeMode.LIFECYCLE.READY;
```

Remove `_settings`, `_settingsWatchingListIds`, and all `settings.connect(...)` watchers from the constructor.

- [ ] **Step 2: Add `updateProfile()` and window config helpers**

Add methods to `QuakeMode`:

```js
/**
 * Updates profile config for a live QuakeMode instance.
 *
 * @param {object} profile - Normalized profile config.
 * @returns {void}
 */
updateProfile(profile) {
    this._profile = profile;

    if (!this.terminalWindow) {
        return;
    }

    this._fitTerminalToMainMonitor();
    this._handleAlwaysOnTop();
    this._configureSkipTaskbarProperty();
}

/**
 * Gets the active window configuration.
 *
 * @returns {object} Profile window config.
 */
get windowConfig() {
    return this._profile.window;
}
```

- [ ] **Step 3: Replace global settings reads with profile window reads**

Make these substitutions in `src/quake-mode.js`:

```js
this._settings.get_int('animation-time')
```

becomes:

```js
this.windowConfig.animationTime
```

```js
this._settings.get_int('vertical-size')
this._settings.get_int('horizontal-size')
this._settings.get_int('horizontal-alignment')
```

become:

```js
this.windowConfig.verticalSize
this.windowConfig.horizontalSize
this.windowConfig.horizontalAlignment
```

```js
this._settings.get_boolean('auto-hide-window')
this._settings.get_boolean('always-on-top')
this._settings.get_boolean('skip-taskbar')
```

become:

```js
this.windowConfig.autoHide
this.windowConfig.alwaysOnTop
this.windowConfig.skipTaskbar
```

Rewrite `monitorDisplayScreenIndex` around `this.windowConfig.monitorMode`:

```js
get monitorDisplayScreenIndex() {
    const { monitorMode, monitorScreen } = this.windowConfig;

    if (monitorMode === 'leftmost') {
        return this._getMonitorIndexByPosition('leftmost');
    }

    if (monitorMode === 'center') {
        return this._getMonitorIndexByPosition('center');
    }

    if (monitorMode === 'rightmost') {
        return this._getMonitorIndexByPosition('rightmost');
    }

    if (monitorMode === 'current') {
        return Shell.Global.get().display.get_current_monitor();
    }

    if (monitorMode === 'primary') {
        return Shell.Global.get().display.get_primary_monitor();
    }

    const availableDisplaysIndexes = Shell.Global.get().display.get_n_monitors() - 1;

    if (monitorScreen >= 0 && monitorScreen <= availableDisplaysIndexes) {
        return monitorScreen;
    }

    return Shell.Global.get().display.get_primary_monitor();
}
```

- [ ] **Step 4: Use profile actor name and coordinator**

Replace actor-name checks and assignments:

```js
actor.get_name() === 'quake-terminal'
actor.set_name('quake-terminal')
```

with:

```js
actor.get_name() === this._actorName
actor.set_name(this._actorName)
```

After assigning `this._terminalWindow = ourWindow`, register the actor:

```js
this._patchCoordinator.registerActor(actor);
```

In `destroy()`, before clearing `this._terminalWindow`, unregister the actor:

```js
if (this.actor) {
    this._patchCoordinator.unregisterActor(this.actor);
}
```

Remove `_configureActorCloseAnimation()` and all direct `Main.wm._shouldAnimateActor` restore logic from `QuakeMode`.

- [ ] **Step 5: Use profile launch args**

In `_launchTerminalWindow()`, replace the `launch-args-map` lookup and command construction with:

```js
const exec = info.get_string('Exec');
const fullCommand = buildLaunchCommand(exec, this._profile.launchArgs);
```

Keep `GLib.shell_parse_argv(fullCommand)` and `_spawn(argv, cancellable)` unchanged.

Remove `_cleanDesktopFileExec(exec)` from `QuakeMode` after confirming no references remain.

- [ ] **Step 6: Run targeted lint**

```bash
npx eslint src/quake-mode.js src/launch-command.js src/shell-patch-coordinator.js
```

Expected: passes.

- [ ] **Step 7: Commit Task 7**

```bash
git add src/quake-mode.js src/shell-patch-coordinator.js
git commit -m "Make QuakeMode consume profile configuration" -m "Prepare window management for multiple independent app profiles.\n\nConstraint: profile-owned window behavior must not read legacy global settings\nRejected: sharing one Gio.Settings object inside every QuakeMode | prevents independent profile behavior\nConfidence: medium\nScope-risk: moderate\nDirective: Keep app/window identity tied to profile.id, not appId alone\nTested: npx eslint src/quake-mode.js src/launch-command.js src/shell-patch-coordinator.js\nNot-tested: live GNOME toggle behavior"
```

---

### Task 8: Rewrite extension runtime orchestration

**Files:**
- Modify: `src/extension.js`

- [ ] **Step 1: Replace single-instance fields in `enable()`**

Update imports in `src/extension.js`:

```js
import { diffProfiles } from './profile-diff.js';
import { loadProfiles } from './profile-store.js';
import { getValidRuntimeProfiles, validateProfiles } from './profile-validation.js';
import { QuakeMode } from './quake-mode.js';
import { ShellPatchCoordinator } from './shell-patch-coordinator.js';
```

Initialize fields in `enable()`:

```js
this._settings = this.getSettings();
this._appSystem = Shell.AppSystem.get_default();
this._profiles = [];
this._profilesById = new Map();
this._quakeModesByProfileId = new Map();
this._registeredBindingNames = new Map();
this._profileSlots = new Map();
this._patchCoordinator = new ShellPatchCoordinator();
this._patchCoordinator.install();
this._profilesChangedId = this._settings.connect('changed::profiles', () => {
    this._reloadProfiles();
});
this._reloadProfiles();
```

- [ ] **Step 2: Add profile loading helpers**

Add methods to `QuakeTerminalExtension`:

```js
_loadProfilesFromSettings() {
    return loadProfiles(this._settings.get_string('profiles'), {
        warn: message => console.warn(message),
    });
}

_rebuildProfileMaps(profiles) {
    this._profiles = profiles;
    this._profilesById = new Map(profiles.map(profile => [profile.id, profile]));
    this._profileSlots = new Map(profiles.map((profile, index) => [profile.id, index]));
}

_reloadProfiles() {
    const nextProfiles = getValidRuntimeProfiles(this._loadProfilesFromSettings());
    const validation = validateProfiles(nextProfiles);

    if (!validation.valid) {
        validation.errors.forEach(error => console.warn(`Invalid profile: ${JSON.stringify(error)}`));
    }

    const actions = diffProfiles(this._profiles, nextProfiles);
    this._rebuildProfileMaps(nextProfiles);
    actions.forEach(action => this._applyProfileAction(action));
}
```

- [ ] **Step 3: Add keybinding registration methods**

Add methods:

```js
_bindingNameForProfile(profileId) {
    return `profile-shortcut-${this._profileSlots.get(profileId)}`;
}

_registerProfile(profileId) {
    const profile = this._profilesById.get(profileId);

    if (!profile) {
        return;
    }

    const bindingName = this._bindingNameForProfile(profileId);

    this._settings.set_strv(bindingName, [profile.shortcut]);

    try {
        Main.wm.addKeybinding(
            bindingName,
            this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._handleProfileHotkey(profileId).catch(reason => console.log(reason))
        );
        this._registeredBindingNames.set(profileId, bindingName);
    } catch (error) {
        Main.notify(_(`Failed to register shortcut for ${profile.appId}`));
        console.warn(`Failed to register profile shortcut ${profile.id}: ${error}`);
    }
}

_unregisterProfile(profileId) {
    const bindingName = this._registeredBindingNames.get(profileId);

    if (!bindingName) {
        return;
    }

    Main.wm.removeKeybinding(bindingName);
    this._settings.set_strv(bindingName, []);
    this._registeredBindingNames.delete(profileId);
}
```

Slot assignment uses the profile list order after validation. Version 1 supports up to 20 profiles, enforced by `profile-validation.js`, and mirrors each profile shortcut into `profile-shortcut-N` before registering that binding name. The JSON `profiles` value remains the only user-facing source of truth.

- [ ] **Step 4: Add action application and hotkey handling**

Add methods:

```js
_applyProfileAction(action) {
    if (action.type === 'register') {
        this._registerProfile(action.profileId);
        return;
    }

    if (action.type === 'unregister') {
        this._unregisterProfile(action.profileId);
        return;
    }

    if (action.type === 'rebind') {
        this._unregisterProfile(action.profileId);
        this._registerProfile(action.profileId);
        return;
    }

    if (action.type === 'destroy') {
        this._destroyQuakeMode(action.profileId);
        return;
    }

    if (action.type === 'apply-window-update') {
        this._quakeModesByProfileId.get(action.profileId)?.updateProfile(
            this._profilesById.get(action.profileId)
        );
    }
}

_destroyQuakeMode(profileId) {
    const quakeMode = this._quakeModesByProfileId.get(profileId);

    if (!quakeMode) {
        return;
    }

    quakeMode.destroy();
    this._quakeModesByProfileId.delete(profileId);
}

async _handleProfileHotkey(profileId) {
    const profile = this._profilesById.get(profileId);

    if (!profile) {
        return;
    }

    let quakeMode = this._quakeModesByProfileId.get(profileId);

    if (this._isQuakeModeBusy(quakeMode)) {
        return;
    }

    if (!quakeMode || quakeMode._internalState === QuakeMode.LIFECYCLE.DEAD) {
        const app = this._appSystem.lookup_app(profile.appId);

        if (!app) {
            Main.notify(_(`No application found with id ${profile.appId}. Skipping ...`));
            return;
        }

        quakeMode = new QuakeMode(app, profile, this._patchCoordinator);
        this._quakeModesByProfileId.set(profileId, quakeMode);
    }

    await quakeMode.toggle();
}

_isQuakeModeBusy(quakeMode) {
    return !!quakeMode && (
        quakeMode._internalState === QuakeMode.LIFECYCLE.STARTING ||
        quakeMode._internalState === QuakeMode.LIFECYCLE.CREATED_ACTOR
    );
}
```

- [ ] **Step 5: Update `disable()` cleanup**

Replace single binding cleanup with:

```js
disable() {
    for (const profileId of this._registeredBindingNames.keys()) {
        this._unregisterProfile(profileId);
    }

    for (const profileId of this._quakeModesByProfileId.keys()) {
        this._destroyQuakeMode(profileId);
    }

    if (this._profilesChangedId) {
        this._settings.disconnect(this._profilesChangedId);
    }

    this._patchCoordinator.uninstall();
    this._settings = null;
    this._appSystem = null;
    this._profiles = [];
    this._profilesById = null;
    this._quakeModesByProfileId = null;
    this._registeredBindingNames = null;
    this._profileSlots = null;
    this._patchCoordinator = null;
    this._profilesChangedId = null;
}
```

- [ ] **Step 6: Run runtime lint and schema compile**

```bash
npx eslint src/extension.js src/quake-mode.js src/profile-store.js src/profile-validation.js src/profile-diff.js src/shell-patch-coordinator.js
make compile
```

Expected: both pass. Confirm with manual log inspection in Task 10 that `profile-shortcut-N` schema slots receive the mirrored accelerator strings before keybinding registration.

- [ ] **Step 7: Commit Task 8**

```bash
git add src/extension.js findings.md
git commit -m "Register quake hotkeys from app profiles" -m "Replace the single terminal shortcut runtime with profile orchestration.\n\nConstraint: every valid enabled profile needs independent runtime state\nRejected: one shared QuakeMode instance | cannot represent multiple app windows or independent behavior\nConfidence: medium\nScope-risk: broad\nDirective: Keep runtime live state keyed by profile.id\nTested: npx eslint src/extension.js src/quake-mode.js src/profile-store.js src/profile-validation.js src/profile-diff.js src/shell-patch-coordinator.js; make compile\nNot-tested: manual GNOME hotkey smoke"
```

---

### Task 9: Replace preferences with profiles-first UI

**Files:**
- Create: `src/prefs-profile-dialog.js`
- Modify: `src/prefs.js`
- Modify: `src/po/POTFILES.in`

- [ ] **Step 1: Create profile dialog module**

Create `src/prefs-profile-dialog.js` with these exported pieces:

```js
import Adw from 'gi://Adw';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { createDefaultProfile } from './profile-store.js';
import { validateProfiles } from './profile-validation.js';

const GioUnix = await import('gi://GioUnix')
    .then(module => module.default)
    .catch(() => Gio);

/**
 * Checks whether an accelerator is valid for profile shortcuts.
 *
 * @param {number | Gdk.ModifierType} mask - Accelerator modifier mask.
 * @param {number} keyval - Accelerator key value.
 * @returns {boolean} Whether the accelerator is valid.
 */
export function isValidAccel(mask, keyval) {
    return Gtk.accelerator_valid(keyval, mask) || (keyval === Gdk.KEY_Tab && mask !== 0);
}

/**
 * Creates an app icon image for preferences rows.
 *
 * @param {Gio.DesktopAppInfo} app - Desktop app info.
 * @returns {Gtk.Image} Icon image.
 */
export function getAppIconImage(app) {
    const appIconString = app?.get_icon()?.to_string() ?? 'icon-missing';

    return new Gtk.Image({
        gicon: Gio.icon_new_for_string(appIconString),
        iconSize: Gtk.IconSize.LARGE,
    });
}

export const AppChooserDialog = GObject.registerClass(
    {
        Signals: { 'app-selected': { param_types: [GObject.TYPE_STRING] } },
    },
    class AppChooserDialog extends Adw.PreferencesWindow {
        /**
         * Initializes the app chooser.
         *
         * @param {Gio.DesktopAppInfo[]} apps - Apps to show.
         * @param {Adw.PreferencesWindow} parent - Parent preferences window.
         */
        _init(apps, parent) {
            super._init({
                modal: true,
                transientFor: parent,
                destroyWithParent: false,
                title: _('Select Application'),
            });

            this.set_default_size(0.7 * parent.defaultWidth, 0.7 * parent.defaultHeight);
            this._group = new Adw.PreferencesGroup();
            const page = new Adw.PreferencesPage();
            page.add(this._group);
            this.add(page);
            apps.forEach(app => this._addAppRow(app));
        }

        /**
         * Adds an application row.
         *
         * @param {Gio.DesktopAppInfo} app - App info.
         * @returns {void}
         */
        _addAppRow(app) {
            const row = new Adw.ActionRow({
                title: app.get_display_name(),
                subtitle: app.get_id(),
                activatable: true,
            });

            row.add_prefix(getAppIconImage(app));
            row.connect('activated', () => {
                this.emit('app-selected', app.get_id());
                this.close();
            });
            this._group.add(row);
        }
    }
);

/**
 * Returns selectable visible desktop apps.
 *
 * @returns {Gio.DesktopAppInfo[]} Selectable app list.
 */
export function getSelectableApps() {
    return Gio.app_info_get_all()
        .filter(app => app.get_id() && app.should_show())
        .sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()));
}

/**
 * Opens a shortcut capture window and calls back with the selected accelerator.
 *
 * @param {Adw.PreferencesPage} page - Parent page.
 * @param {(shortcut: string) => void} onShortcut - Shortcut callback.
 * @returns {void}
 */
export function openShortcutEditor(page, onShortcut) {
    const ctl = new Gtk.EventControllerKey();
    const statusPage = new Adw.StatusPage({
        description: _('Enter new shortcut to toggle this app profile'),
        icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
    });
    const toolbarView = new Adw.ToolbarView({ content: statusPage });
    const headerBar = new Adw.HeaderBar({
        title_widget: new Adw.WindowTitle({ title: _('Set Shortcut') }),
    });
    const editor = new Adw.Window({
        modal: true,
        transient_for: page.get_root(),
        hide_on_close: true,
        width_request: 400,
        height_request: 300,
        resizable: false,
        content: toolbarView,
    });

    toolbarView.add_top_bar(headerBar);
    editor.add_controller(ctl);
    ctl.connect('key-pressed', (unusedController, keyval, keycode, state) => {
        let mask = state & Gtk.accelerator_get_default_mod_mask();
        mask &= ~Gdk.ModifierType.LOCK_MASK;

        if (!mask && (keyval === Gdk.KEY_Escape || keyval === Gdk.KEY_BackSpace)) {
            editor.close();
            return Gdk.EVENT_STOP;
        }

        if (!isValidAccel(mask, keyval)) {
            return Gdk.EVENT_STOP;
        }

        onShortcut(Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask));
        editor.destroy();
        return Gdk.EVENT_STOP;
    });
    editor.present();
}

/**
 * Creates a profile editor dialog. It emits `profile-saved` with a JSON string.
 */
export const ProfileEditorDialog = GObject.registerClass(
    {
        Signals: { 'profile-saved': { param_types: [GObject.TYPE_STRING] } },
    },
    class ProfileEditorDialog extends Adw.PreferencesWindow {
        /**
         * Initializes the editor.
         *
         * @param {object} params - Editor params.
         * @param {Adw.PreferencesWindow} params.parent - Parent window.
         * @param {object[]} params.existingProfiles - Current profiles.
         * @param {object} [params.profile] - Profile being edited.
         */
        _init({ parent, existingProfiles, profile = null }) {
            super._init({
                modal: true,
                transientFor: parent,
                title: profile ? _('Edit Profile') : _('Add Profile'),
                default_width: 520,
                default_height: 700,
            });

            this._parent = parent;
            this._existingProfiles = existingProfiles;
            this._profile = profile || createDefaultProfile();
            this._build();
        }

        /**
         * Builds the dialog UI.
         *
         * @returns {void}
         */
        _build() {
            const page = new Adw.PreferencesPage();
            const appGroup = new Adw.PreferencesGroup({ title: _('Application') });
            const windowGroup = new Adw.PreferencesGroup({ title: _('Window') });
            const advancedGroup = new Adw.PreferencesGroup({ title: _('Advanced') });

            this._appRow = new Adw.ActionRow({ title: _('Application'), activatable: true });
            this._shortcutRow = new Adw.ActionRow({ title: _('Shortcut'), activatable: true });
            this._shortcutLabel = new Gtk.ShortcutLabel({
                disabled_text: _('Select a shortcut'),
                accelerator: this._profile.shortcut,
                valign: Gtk.Align.CENTER,
            });
            this._launchArgsRow = new Adw.EntryRow({
                title: _('Launch Options'),
                text: this._profile.launchArgs,
                show_apply_button: false,
            });

            this._appRow.connect('activated', () => this._openAppChooser());
            this._shortcutRow.connect('activated', () => openShortcutEditor(page, shortcut => {
                this._profile = { ...this._profile, shortcut };
                this._shortcutLabel.set_accelerator(shortcut);
            }));
            this._shortcutRow.add_suffix(this._shortcutLabel);

            appGroup.add(this._appRow);
            appGroup.add(this._shortcutRow);
            this._addWindowRows(windowGroup);
            advancedGroup.add(this._launchArgsRow);
            page.add(appGroup);
            page.add(windowGroup);
            page.add(advancedGroup);

            const toolbarView = new Adw.ToolbarView({ content: page });
            const headerBar = new Adw.HeaderBar();
            const saveButton = new Gtk.Button({ label: _('Save') });
            saveButton.add_css_class('suggested-action');
            saveButton.connect('clicked', () => this._save());
            headerBar.pack_end(saveButton);
            toolbarView.add_top_bar(headerBar);
            this.set_content(toolbarView);
            this._refreshAppRow();
        }

        /**
         * Adds window rows to the editor.
         *
         * @param {Adw.PreferencesGroup} group - Window settings group.
         * @returns {void}
         */
        _addWindowRows(group) {
            const verticalRow = new Adw.SpinRow({
                title: _('Vertical Size'),
                adjustment: new Gtk.Adjustment({ lower: 10, upper: 100, step_increment: 5, value: this._profile.window.verticalSize }),
            });
            const horizontalRow = new Adw.SpinRow({
                title: _('Horizontal Size'),
                adjustment: new Gtk.Adjustment({ lower: 30, upper: 100, step_increment: 5, value: this._profile.window.horizontalSize }),
            });
            const alwaysOnTopRow = new Adw.SwitchRow({ title: _('Always On Top'), active: this._profile.window.alwaysOnTop });
            const autoHideRow = new Adw.SwitchRow({ title: _('Auto Hide Window'), active: this._profile.window.autoHide });
            const skipTaskbarRow = new Adw.SwitchRow({ title: _('Hide In Certain Modes'), active: this._profile.window.skipTaskbar });

            verticalRow.connect('changed', () => this._updateWindow({ verticalSize: verticalRow.get_value() }));
            horizontalRow.connect('changed', () => this._updateWindow({ horizontalSize: horizontalRow.get_value() }));
            alwaysOnTopRow.connect('notify::active', () => this._updateWindow({ alwaysOnTop: alwaysOnTopRow.active }));
            autoHideRow.connect('notify::active', () => this._updateWindow({ autoHide: autoHideRow.active }));
            skipTaskbarRow.connect('notify::active', () => this._updateWindow({ skipTaskbar: skipTaskbarRow.active }));
            group.add(verticalRow);
            group.add(horizontalRow);
            group.add(alwaysOnTopRow);
            group.add(autoHideRow);
            group.add(skipTaskbarRow);
        }

        /**
         * Updates nested window config.
         *
         * @param {object} patch - Window config patch.
         * @returns {void}
         */
        _updateWindow(patch) {
            this._profile = {
                ...this._profile,
                window: {
                    ...this._profile.window,
                    ...patch,
                },
            };
        }

        /**
         * Opens the app chooser.
         *
         * @returns {void}
         */
        _openAppChooser() {
            const dialog = new AppChooserDialog(getSelectableApps(), this._parent);
            dialog.connect('app-selected', (unusedSource, appId) => {
                this._profile = { ...this._profile, appId };
                this._refreshAppRow();
            });
            dialog.present();
        }

        /**
         * Refreshes app row label and icon.
         *
         * @returns {void}
         */
        _refreshAppRow() {
            const app = this._profile.appId ? GioUnix.DesktopAppInfo.new(this._profile.appId) : null;
            this._appRow.set_subtitle(this._profile.appId || _('Select an application'));

            if (app) {
                this._appRow.set_title(app.get_display_name());
            }
        }

        /**
         * Validates and saves the edited profile.
         *
         * @returns {void}
         */
        _save() {
            const profile = {
                ...this._profile,
                launchArgs: this._launchArgsRow.text,
            };
            const profiles = this._existingProfiles.map(existing => existing.id === profile.id ? profile : existing);

            if (!this._existingProfiles.some(existing => existing.id === profile.id)) {
                profiles.push(profile);
            }

            const validation = validateProfiles(profiles);

            if (!validation.valid) {
                this._showValidationError(validation.errors[0]);
                return;
            }

            this.emit('profile-saved', JSON.stringify(profile));
            this.close();
        }

        /**
         * Shows validation error details.
         *
         * @param {object} error - Validation error.
         * @returns {void}
         */
        _showValidationError(error) {
            const dialog = new Adw.MessageDialog({
                transient_for: this,
                heading: _('Profile cannot be saved'),
                body: _(error.code),
            });
            dialog.add_response('ok', _('OK'));
            dialog.present();
        }
    }
);
```

This dialog code must include rows for every `profile.window` field before Task 9 is committed: vertical size, horizontal size, horizontal alignment, monitor mode, monitor screen, animation time, auto-hide, always-on-top, and skip-taskbar. Use the current `prefs.js` monitor and alignment row patterns to construct `Adw.ComboRow` controls for monitor mode and horizontal alignment, and verify each row writes into `this._profile.window`.

- [ ] **Step 2: Replace `fillPreferencesWindow()` with profile list page**

In `src/prefs.js`, import:

```js
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { loadProfiles, serializeProfiles } from './profile-store.js';
import { ProfileEditorDialog, getAppIconImage } from './prefs-profile-dialog.js';
```

Replace old `fillPreferencesWindow(window)` body with:

```js
fillPreferencesWindow(window) {
    const settings = this.getSettings();
    const page = new Adw.PreferencesPage();
    page.set_title(_('Quake Profiles'));
    page.set_name('quake-profile-preferences');

    const profilesGroup = new Adw.PreferencesGroup({ title: _('Profiles') });
    page.add(profilesGroup);

    const refresh = () => {
        while (profilesGroup.get_first_child()) {
            profilesGroup.remove(profilesGroup.get_first_child());
        }

        const profiles = loadProfiles(settings.get_string('profiles'), {
            warn: message => console.warn(message),
        });

        if (!profiles.length) {
            profilesGroup.add(new Adw.ActionRow({
                title: _('No app profiles configured'),
                subtitle: _('Add an app profile to assign a shortcut.'),
            }));
        }

        profiles.forEach(profile => profilesGroup.add(this._createProfileRow(window, settings, profiles, profile)));

        const addRow = new Adw.ActionRow({ title: _('Add Profile'), activatable: true });
        addRow.add_prefix(new Gtk.Image({ icon_name: 'list-add-symbolic' }));
        addRow.connect('activated', () => this._openProfileEditor(window, settings, profiles, null));
        profilesGroup.add(addRow);
    };

    settings.connect('changed::profiles', refresh);
    refresh();
    window.add(page);
    return Promise.resolve();
}
```

Add helper methods to `QuakeTerminalPreferences`:

```js
_createProfileRow(window, settings, profiles, profile) {
    const app = Gio.DesktopAppInfo.new(profile.appId);
    const row = new Adw.ActionRow({
        title: app?.get_display_name() ?? _('Application not found'),
        subtitle: `${profile.shortcut || _('No shortcut')} · ${profile.window.verticalSize}% × ${profile.window.horizontalSize}%`,
        activatable: true,
    });
    const enableSwitch = new Gtk.Switch({ active: profile.enabled, valign: Gtk.Align.CENTER });
    const deleteButton = Gtk.Button.new_from_icon_name('user-trash-symbolic');

    row.add_prefix(getAppIconImage(app));
    row.add_suffix(enableSwitch);
    row.add_suffix(deleteButton);
    row.connect('activated', () => this._openProfileEditor(window, settings, profiles, profile));
    enableSwitch.connect('notify::active', () => {
        this._saveProfiles(settings, profiles.map(existing => existing.id === profile.id
            ? { ...existing, enabled: enableSwitch.active }
            : existing));
    });
    deleteButton.connect('clicked', () => {
        this._saveProfiles(settings, profiles.filter(existing => existing.id !== profile.id));
    });

    return row;
}

_openProfileEditor(window, settings, profiles, profile) {
    const dialog = new ProfileEditorDialog({ parent: window, existingProfiles: profiles, profile });
    dialog.connect('profile-saved', (unusedSource, rawProfile) => {
        const savedProfile = JSON.parse(rawProfile);
        const nextProfiles = profiles.some(existing => existing.id === savedProfile.id)
            ? profiles.map(existing => existing.id === savedProfile.id ? savedProfile : existing)
            : [...profiles, savedProfile];
        this._saveProfiles(settings, nextProfiles);
    });
    dialog.present();
}

_saveProfiles(settings, profiles) {
    settings.set_string('profiles', serializeProfiles(profiles));
}
```

- [ ] **Step 3: Update translation source file list**

Add this line to `src/po/POTFILES.in`:

```text
src/prefs-profile-dialog.js
```

- [ ] **Step 4: Run preferences lint and compile**

```bash
npx eslint src/prefs.js src/prefs-profile-dialog.js
make compile
```

Expected: lint and compile pass. If `Adw.PreferencesGroup.remove()` is unavailable, replace the group rebuild with removing and recreating the entire group on settings change.

- [ ] **Step 5: Commit Task 9**

```bash
git add src/prefs.js src/prefs-profile-dialog.js src/po/POTFILES.in
git commit -m "Replace preferences with profile editor" -m "Expose arbitrary app profiles with per-profile shortcuts and window settings.\n\nConstraint: users must configure new profiles manually after upgrade\nRejected: keeping the legacy single terminal UI | it writes settings no longer used by runtime\nConfidence: medium\nScope-risk: broad\nDirective: Keep validation in profile-validation and storage writes through profile-store\nTested: npx eslint src/prefs.js src/prefs-profile-dialog.js; make compile\nNot-tested: visual preferences smoke"
```

---

### Task 10: Documentation, verification, and final cleanup

**Files:**
- Modify: `README.md`
- Modify: `src/metadata.json`
- Modify: `src/po/Quake-Terminal.pot` if strings are regenerated
- Modify: `src/po/ru.po` and `src/po/tr.po` only if maintainers expect checked-in translation updates

- [ ] **Step 1: Update README product copy**

Change README overview and feature bullets from single terminal-only wording to profile wording. Use this wording:

```markdown
The GNOME Shell Extension - Quake Terminal provides Quake-style drop-down windows for desktop applications. Configure one or more app profiles, assign each profile a shortcut, and tune each profile's size, position, launch arguments, and window behavior independently.

Key features include:

- **Profile Hotkeys:** Assign different shortcuts to different desktop applications.
- **Per-App Window Behavior:** Configure size, monitor placement, animation timing, auto-hide, always-on-top, and taskbar visibility per profile.
- **Advanced Launch Options:** Append profile-specific command-line arguments when launching an application.
- **Multi-Display Support:** Choose where each app profile appears on multi-monitor setups.
```

Keep a note that the extension name remains “Quake Terminal” even though profiles can target arbitrary apps.

- [ ] **Step 2: Update metadata description**

In `src/metadata.json`, change the description to:

```json
"description": "Assign Quake-style hotkeys and window behavior to desktop app profiles"
```

Do not change version fields manually.

- [ ] **Step 3: Regenerate translation template**

Run:

```bash
(cd src/po && ./update_strings.sh)
```

Expected: `src/po/Quake-Terminal.pot` updates with new strings. If the script fails because `xgettext` is missing, record the exact error in `progress.md` and leave translation regeneration as a known local dependency gap.

- [ ] **Step 4: Run full automated verification**

```bash
npm test
npx eslint .
make compile
make pack
```

Expected:

- `npm test` passes all Node tests.
- `npx eslint .` passes.
- `make compile` prints `Compiled schemas`.
- `make pack` creates `quake-terminal@diegodario88.github.io.shell-extension.zip`.

- [ ] **Step 5: Run manual GNOME smoke**

Install and test in a nested GNOME Shell session:

```bash
make install
dbus-run-session -- gnome-shell --nested --wayland
```

Manual checks:

- Add two different app profiles with different shortcuts.
- Confirm each shortcut toggles the intended app.
- Confirm different profile sizes or monitor modes apply independently.
- Confirm auto-hide affects only the profile being tested.
- Disable one profile and confirm its shortcut no longer triggers.
- Delete one profile and confirm its keybinding no longer triggers.
- Try saving a duplicate app and confirm preferences blocks it.
- Try saving a duplicate shortcut and confirm preferences blocks it.
- Temporarily damage the `profiles` GSettings value and confirm preferences/runtime do not crash.
- Configure a profile for an app, uninstall or hide that app, and confirm only that profile is skipped.

Record exact smoke results in `progress.md`.

- [ ] **Step 6: Final git review**

```bash
git status --short
git log --oneline -10
git diff --check
```

Expected:

- Only intended files are modified.
- Recent commits follow Lore protocol.
- `git diff --check` reports no whitespace errors.

- [ ] **Step 7: Commit docs and verification updates**

```bash
git add README.md src/metadata.json src/po/POTFILES.in src/po/Quake-Terminal.pot progress.md
git commit -m "Document multi-app profile behavior" -m "Align user-facing documentation with the new profile-driven hotkey model.\n\nConstraint: extension name remains Quake Terminal while behavior expands beyond terminals\nRejected: leaving terminal-only README copy | it would misdescribe arbitrary app support\nConfidence: high\nScope-risk: narrow\nDirective: Keep docs describing profiles as the user-facing configuration unit\nTested: npm test; npx eslint .; make compile; make pack; manual GNOME smoke recorded in progress.md\nNot-tested: GNOME Extensions website publication"
```

If `progress.md` should remain local-only, do not add it; instead include manual smoke output in the final response and commit only project docs/source artifacts.

---

## Final Acceptance Criteria

- `profiles` GSettings key exists and defaults to `[]`.
- New users see an empty profiles UI and can add arbitrary visible desktop apps.
- Existing legacy settings are not auto-migrated.
- Preferences blocks duplicate apps and duplicate shortcuts.
- Runtime registers independent hotkeys for every enabled valid profile up to the 20-profile shortcut slot limit.
- Each profile owns its live `QuakeMode` instance keyed by `profile.id`.
- Profile window settings are independent.
- Advanced launch options are per profile and are appended to cleaned desktop `Exec` commands.
- Multiple live instances do not fight over `Main.wm._shouldAnimateActor`.
- `npm test`, `npx eslint .`, `make compile`, and `make pack` pass.
- Manual GNOME smoke confirms two app profiles work independently.

## Execution Notes

- Prefer subagent-driven execution: one fresh subagent per task, then leader review before the next task.
- Do not broaden scope to same-app multi-profile support in this version.
- Do not remove legacy schema keys in this version.
- GNOME keybinding APIs require string-array schema keys, so implementation mirrors JSON profile shortcuts into `profile-shortcut-0` through `profile-shortcut-19` before registration. Do not try to register arbitrary binding names that are absent from the schema.
