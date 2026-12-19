/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_PROFILE_COUNT,
  createDefaultProfile,
  loadProfiles,
} from "../src/profile-store.js";
import {
  getValidRuntimeProfiles,
  globalShortcutKey,
  validateProfiles,
} from "../src/profile-validation.js";

const VALIDATION_ERROR_KEYS = Object.freeze([
  "code",
  "scope",
  "field",
  "profileIndex",
  "profileId",
  "otherProfileIndex",
  "otherProfileId",
  "value",
  "limit",
  "count",
]);

function assertErrorIncludes(error, expected) {
  assert.deepEqual(Object.keys(error), VALIDATION_ERROR_KEYS);

  const actual = Object.fromEntries(
    Object.keys(expected).map((key) => [key, error[key]])
  );

  assert.deepEqual(actual, expected);
}

describe("profile-validation", () => {
  it("rejects plain typing, shift-only text and navigation keys even outside GTK", () => {
    for (const shortcut of ["b", "1", "space", "KP_1", "<Shift>b", "Return", "<Shift>Tab",
      "Cyrillic_ya", "kana_A", "Left", "<unknown>t", "0x38", "<Control>", "F36"]) {
      const p = createDefaultProfile({ appId: "demo.desktop", shortcut });
      assert.equal(validateProfiles([p]).errors[0].code, "unsafe-shortcut", shortcut);
      assert.deepEqual(getValidRuntimeProfiles([p]), []);
    }
    for (const shortcut of ["<Ctrl>b", "<Super>1", "<Alt>Tab", "F1", "F35", "<Shift>F12",
      "XF86AudioPlay", "AudioMute", "Print", "grave", "<Control><Shift>e"]) {
      assert.ok(globalShortcutKey(shortcut), shortcut);
    }
  });

  it("compares modifier aliases, case and order without rewriting the stored accelerator", () => {
    const first = createDefaultProfile({ id: "a", appId: "a.desktop", shortcut: "<Ctrl><Shift>E" });
    for (const shortcut of ["<Shift><Control>e", "<Primary><Shift>e", "<ctl><shift>e"]) {
      const second = createDefaultProfile({ id: "b", appId: "b.desktop", shortcut });
      assert.equal(validateProfiles([first, second]).errors[0].code, "duplicate-shortcut");
      assert.deepEqual(getValidRuntimeProfiles([first, second]), []);
      assert.equal(second.shortcut, shortcut);
    }
  });

  it("reports non-array profile lists as invalid", () => {
    for (const profiles of [null, {}, "not-array"]) {
      const result = validateProfiles(profiles);

      assert.equal(result.valid, false);
      assert.equal(result.errors.length, 1);
      assertErrorIncludes(result.errors[0], {
        code: "invalid-profiles",
        scope: "profiles",
        field: null,
        profileIndex: null,
        profileId: null,
        otherProfileIndex: null,
        otherProfileId: null,
        value: null,
        limit: null,
        count: null,
      });
    }
  });

  it("reports malformed profile entries without throwing", () => {
    const validProfile = createDefaultProfile({
      id: "p_valid",
      appId: "valid.desktop",
      shortcut: "<Super>v",
    });
    const result = validateProfiles([null, validProfile]);

    assert.equal(result.valid, false);
    assert.equal(result.errors.length, 1);
    assertErrorIncludes(result.errors[0], {
      code: "invalid-profile",
      scope: "profile",
      field: null,
      profileIndex: 0,
      profileId: null,
      value: null,
    });
    assert.deepEqual(getValidRuntimeProfiles([null]), []);
    assert.deepEqual(
      getValidRuntimeProfiles([null, validProfile]).map(
        (profile) => profile.id
      ),
      ["p_valid"]
    );
  });

  it("reports missing app and shortcut", () => {
    const result = validateProfiles([
      createDefaultProfile({
        id: "p_missing",
        appId: "",
        shortcut: "",
      }),
    ]);

    assert.equal(result.valid, false);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["missing-app", "missing-shortcut"]
    );
    assertErrorIncludes(result.errors[0], {
      code: "missing-app",
      scope: "profile",
      field: "appId",
      profileIndex: 0,
      profileId: "p_missing",
      value: null,
    });
    assertErrorIncludes(result.errors[1], {
      code: "missing-shortcut",
      scope: "profile",
      field: "shortcut",
      profileIndex: 0,
      profileId: "p_missing",
      value: null,
    });
  });

  it("rejects non-string required fields and excludes them at runtime", () => {
    const profiles = [
      {
        id: 1,
        appId: "a.desktop",
        shortcut: "<Super>a",
        enabled: true,
      },
      {
        id: "p_bad_app",
        appId: 42,
        shortcut: "<Super>b",
        enabled: true,
      },
      {
        id: "p_bad_shortcut",
        appId: "shortcut.desktop",
        shortcut: 9,
        enabled: true,
      },
      createDefaultProfile({
        id: "p_valid",
        appId: "valid.desktop",
        shortcut: "<Super>v",
      }),
    ];
    const result = validateProfiles(profiles);

    assert.equal(result.valid, false);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["invalid-field-type", "invalid-field-type", "invalid-field-type"]
    );
    assertErrorIncludes(result.errors[0], {
      code: "invalid-field-type",
      scope: "profile",
      field: "id",
      profileIndex: 0,
      profileId: null,
      value: 1,
    });
    assertErrorIncludes(result.errors[1], {
      code: "invalid-field-type",
      scope: "profile",
      field: "appId",
      profileIndex: 1,
      profileId: "p_bad_app",
      value: 42,
    });
    assertErrorIncludes(result.errors[2], {
      code: "invalid-field-type",
      scope: "profile",
      field: "shortcut",
      profileIndex: 2,
      profileId: "p_bad_shortcut",
      value: 9,
    });
    assert.deepEqual(
      getValidRuntimeProfiles(profiles).map((profile) => profile.id),
      ["p_valid"]
    );
  });

  it("rejects non-boolean enabled and does not treat truthy values as enabled", () => {
    const profiles = [
      {
        id: "p_truthy_enabled",
        appId: "truthy.desktop",
        shortcut: "<Super>y",
        enabled: "yes",
      },
      createDefaultProfile({
        id: "p_valid",
        appId: "valid.desktop",
        shortcut: "<Super>v",
      }),
    ];
    const result = validateProfiles(profiles);

    assert.equal(result.valid, false);
    assert.equal(result.errors.length, 1);
    assertErrorIncludes(result.errors[0], {
      code: "invalid-enabled",
      scope: "profile",
      field: "enabled",
      profileIndex: 0,
      profileId: "p_truthy_enabled",
      value: "yes",
    });
    assert.deepEqual(
      getValidRuntimeProfiles(profiles).map((profile) => profile.id),
      ["p_valid"]
    );
  });

  it("rejects duplicate profile ids", () => {
    const result = validateProfiles([
      createDefaultProfile({
        id: "p_same",
        appId: "a.desktop",
        shortcut: "<Super>a",
      }),
      createDefaultProfile({
        id: "p_same",
        appId: "b.desktop",
        shortcut: "<Super>b",
      }),
    ]);

    assert.equal(result.valid, false);
    assertErrorIncludes(result.errors[0], {
      code: "duplicate-id",
      scope: "profiles",
      field: "id",
      profileIndex: 1,
      profileId: "p_same",
      otherProfileIndex: 0,
      otherProfileId: "p_same",
      value: "p_same",
    });
  });

  it("rejects duplicate apps in version 1", () => {
    const result = validateProfiles([
      createDefaultProfile({
        id: "p_1",
        appId: "a.desktop",
        shortcut: "<Super>a",
      }),
      createDefaultProfile({
        id: "p_2",
        appId: "a.desktop",
        shortcut: "<Super>b",
      }),
    ]);

    assert.equal(result.valid, false);
    assertErrorIncludes(result.errors[0], {
      code: "duplicate-app",
      scope: "profiles",
      field: "appId",
      profileIndex: 1,
      profileId: "p_2",
      otherProfileIndex: 0,
      otherProfileId: "p_1",
      value: "a.desktop",
    });
  });

  it("rejects duplicate shortcuts", () => {
    const result = validateProfiles([
      createDefaultProfile({
        id: "p_1",
        appId: "a.desktop",
        shortcut: "<Super>a",
      }),
      createDefaultProfile({
        id: "p_2",
        appId: "b.desktop",
        shortcut: "<Super>a",
      }),
    ]);

    assert.equal(result.valid, false);
    assertErrorIncludes(result.errors[0], {
      code: "duplicate-shortcut",
      scope: "profiles",
      field: "shortcut",
      profileIndex: 1,
      profileId: "p_2",
      otherProfileIndex: 0,
      otherProfileId: "p_1",
      value: "<Super>a",
    });
  });

  it("rejects more profiles than available shortcut slots", () => {
    const profiles = Array.from(
      { length: MAX_PROFILE_COUNT + 1 },
      (unusedValue, index) =>
        createDefaultProfile({
          id: `p_${index}`,
          appId: `app-${index}.desktop`,
          shortcut: `<Super>${index}`,
        })
    );
    const result = validateProfiles(profiles);

    assert.equal(result.valid, false);
    assertErrorIncludes(result.errors[0], {
      code: "too-many-profiles",
      scope: "profiles",
      field: null,
      profileIndex: null,
      profileId: null,
      value: MAX_PROFILE_COUNT + 1,
      limit: MAX_PROFILE_COUNT,
      count: MAX_PROFILE_COUNT + 1,
    });
  });

  it("returns only enabled valid runtime profiles", () => {
    const profiles = [
      createDefaultProfile({
        id: "p_1",
        appId: "a.desktop",
        shortcut: "<Super>a",
      }),
      createDefaultProfile({
        id: "p_2",
        appId: "b.desktop",
        shortcut: "<Super>b",
        enabled: false,
      }),
      createDefaultProfile({ id: "p_3", appId: "", shortcut: "<Super>c" }),
    ];

    assert.deepEqual(
      getValidRuntimeProfiles(profiles).map((profile) => profile.id),
      ["p_1"]
    );
  });

  it("returns no runtime profiles for non-array profile lists", () => {
    assert.deepEqual(getValidRuntimeProfiles("not-array"), []);
  });

  it("filters both participants in duplicate runtime profiles", () => {
    const profiles = [
      createDefaultProfile({
        id: "p_app_a",
        appId: "same.desktop",
        shortcut: "<Super>a",
      }),
      createDefaultProfile({
        id: "p_app_b",
        appId: "same.desktop",
        shortcut: "<Super>b",
      }),
      createDefaultProfile({
        id: "p_shortcut_a",
        appId: "shortcut-a.desktop",
        shortcut: "<Super>s",
      }),
      createDefaultProfile({
        id: "p_shortcut_b",
        appId: "shortcut-b.desktop",
        shortcut: "<Super>s",
      }),
      createDefaultProfile({
        id: "p_valid",
        appId: "valid.desktop",
        shortcut: "<Super>v",
      }),
    ];

    assert.deepEqual(
      getValidRuntimeProfiles(profiles).map((profile) => profile.id),
      ["p_valid"]
    );
  });

  it("fails closed across disabled profiles before runtime filtering", () => {
    const profiles = [
      createDefaultProfile({
        id: "p_disabled_app",
        appId: "same-app.desktop",
        shortcut: "<Super>d",
        enabled: false,
      }),
      createDefaultProfile({
        id: "p_enabled_app",
        appId: "same-app.desktop",
        shortcut: "<Super>a",
      }),
      createDefaultProfile({
        id: "p_disabled_shortcut",
        appId: "disabled-shortcut.desktop",
        shortcut: "<Super>s",
        enabled: false,
      }),
      createDefaultProfile({
        id: "p_enabled_shortcut",
        appId: "enabled-shortcut.desktop",
        shortcut: "<Super>s",
      }),
      createDefaultProfile({
        id: "p_valid",
        appId: "valid.desktop",
        shortcut: "<Super>v",
      }),
    ];

    assert.equal(validateProfiles(profiles).valid, false);
    assert.deepEqual(
      getValidRuntimeProfiles(profiles).map((profile) => profile.id),
      ["p_valid"]
    );
  });

  it("does not return runtime profiles when profile count exceeds slots", () => {
    const profiles = Array.from(
      { length: MAX_PROFILE_COUNT + 1 },
      (unusedValue, index) =>
        createDefaultProfile({
          id: `p_${index}`,
          appId: `app-${index}.desktop`,
          shortcut: `<Super>${index}`,
        })
    );

    assert.deepEqual(getValidRuntimeProfiles(profiles), []);
  });

  it("validates and filters normalized damaged JSON-derived profiles", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        [],
        {
          id: "p_empty_required",
          appId: "",
          shortcut: "",
          window: [],
        },
        {
          id: "p_good",
          appId: "good.desktop",
          shortcut: "<Super>g",
          window: [],
        },
        {
          id: "p_bad_enabled_yes",
          appId: "bad-enabled-yes.desktop",
          shortcut: "<Super>y",
          enabled: "yes",
          window: [],
        },
        {
          id: "p_bad_enabled_false",
          appId: "bad-enabled-false.desktop",
          shortcut: "<Super>f",
          enabled: "false",
          window: [],
        },
      ])
    );
    const result = validateProfiles(profiles);

    assert.equal(result.valid, false);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      [
        "missing-id",
        "missing-app",
        "missing-shortcut",
        "missing-app",
        "missing-shortcut",
        "invalid-enabled",
        "invalid-enabled",
      ]
    );
    assertErrorIncludes(result.errors[5], {
      code: "invalid-enabled",
      scope: "profile",
      field: "enabled",
      profileIndex: 3,
      profileId: "p_bad_enabled_yes",
      value: "yes",
    });
    assertErrorIncludes(result.errors[6], {
      code: "invalid-enabled",
      scope: "profile",
      field: "enabled",
      profileIndex: 4,
      profileId: "p_bad_enabled_false",
      value: "false",
    });
    assert.deepEqual(getValidRuntimeProfiles(profiles), [profiles[2]]);
  });
});
