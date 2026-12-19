/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultProfile } from "../src/profile-store.js";
import * as preferencesValidation from "../src/prefs-profile-validation.js";
import {
  buildProfileDeleteCandidate,
  buildProfileEnableToggleCandidate,
  buildProfileRowCandidate,
  formatProfileValidationErrors,
  isProfileEnabledActive,
  normalizeProfileForPreferencesEdit,
  validateProfilePreferences,
  validateProfileSaveCandidate,
} from "../src/prefs-profile-validation.js";

function profile(overrides = {}) {
  return createDefaultProfile({
    id: "p_valid",
    appId: "valid.desktop",
    shortcut: "<Super>v",
    ...overrides,
  });
}

describe("prefs-profile-validation", () => {
  it("applies a switch to the latest version and preserves unrelated insertions", () => {
    const before = profile();
    const inserted = profile({ id: "b", appId: "b.desktop", shortcut: "F9" });
    const edited = profile({ window: { animationTime: 0 }, future: "keep" });
    const latest = [inserted, edited];
    const result = buildProfileRowCandidate(latest, [before], 0, false);
    assert.equal(result.valid, true);
    assert.deepEqual(result.profiles, [inserted, { ...edited, enabled: false }]);
    assert.equal(edited.enabled, true);
    assert.deepEqual(buildProfileRowCandidate(latest, [edited], 0, null).profiles, [inserted]);
  });

  it("refuses to delete a changed row or toggle a replaced one", () => {
    const before = profile();
    for (const latest of [[], [profile({ appId: "other.desktop" })], [before, before]]) {
      for (const action of [null, false]) {
        const result = buildProfileRowCandidate(latest, [before], 0, action);
        assert.equal(result.valid, false);
        assert.equal(result.errors[0].code, "profile-changed");
        assert.equal(result.profiles, latest);
      }
    }
    assert.equal(buildProfileRowCandidate([profile({ shortcut: "F12" })], [before], 0, null).valid, false);
  });

  it("only repairs ambiguous rows in their original position", () => {
    const good = profile();
    for (const id of ["", good.id]) {
      const damaged = profile({ id, appId: "other.desktop", shortcut: "F11" });
      const rows = [good, damaged];
      assert.deepEqual(buildProfileRowCandidate(rows, rows, 1, null).profiles, [good]);
      assert.equal(buildProfileRowCandidate([damaged, good], rows, 1, null).valid, false);
      assert.equal(buildProfileRowCandidate(rows, rows, 1, false).valid, false);
    }
  });

  it("treats non-boolean enabled as inactive for switch rendering", () => {
    assert.equal(isProfileEnabledActive(profile({ enabled: true })), true);
    assert.equal(isProfileEnabledActive(profile({ enabled: false })), false);
    assert.equal(isProfileEnabledActive(profile({ enabled: "yes" })), false);
    assert.equal(isProfileEnabledActive(profile({ enabled: 1 })), false);
    assert.equal(isProfileEnabledActive({}), false);
  });

  it("normalizes invalid enabled on the editable profile copy", () => {
    const source = profile({ enabled: "yes" });
    const editableProfile = normalizeProfileForPreferencesEdit(source);

    assert.notEqual(editableProfile, source);
    assert.equal(source.enabled, "yes");
    assert.equal(editableProfile.enabled, false);
  });

  it("blocks enable toggles that would keep an invalid profile list", () => {
    const profiles = [
      profile({ id: "p_damaged", enabled: "yes" }),
      profile({ id: "p_other", appId: "other.desktop", shortcut: "<Super>o" }),
    ];
    const result = buildProfileEnableToggleCandidate(
      profiles,
      "p_damaged",
      true
    );

    assert.equal(result.valid, false);
    assert.equal(result.profiles, profiles);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["invalid-enabled"]
    );
  });

  it("returns a validated candidate when an enable toggle produces a valid list", () => {
    const profiles = [profile({ enabled: false })];
    const result = buildProfileEnableToggleCandidate(profiles, "p_valid", true);

    assert.equal(result.valid, true);
    assert.notEqual(result.profiles, profiles);
    assert.equal(result.profiles[0].enabled, true);
    assert.deepEqual(result.errors, []);
  });

  it("allows deleting the damaged profile when the remaining candidate is valid", () => {
    const profiles = [
      profile({ id: "p_damaged", enabled: "yes" }),
      profile({ id: "p_other", appId: "other.desktop", shortcut: "<Super>o" }),
    ];
    const result = buildProfileDeleteCandidate(profiles, "p_damaged");

    assert.equal(result.valid, true);
    assert.notEqual(result.profiles, profiles);
    assert.deepEqual(
      result.profiles.map((currentProfile) => currentProfile.id),
      ["p_other"]
    );
    assert.deepEqual(result.errors, []);
  });

  it("blocks deleting another profile when the remaining candidate is invalid", () => {
    const profiles = [
      profile({ id: "p_damaged", enabled: "yes" }),
      profile({ id: "p_other", appId: "other.desktop", shortcut: "<Super>o" }),
    ];
    const result = buildProfileDeleteCandidate(profiles, "p_other");

    assert.equal(result.valid, false);
    assert.equal(result.profiles, profiles);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["invalid-enabled"]
    );
  });

  it("returns the original profiles and a no-write signal for invalid save candidates", () => {
    const profiles = [profile({ enabled: "yes" })];
    const result = validateProfileSaveCandidate(profiles);

    assert.equal(result.valid, false);
    assert.equal(result.shouldWrite, false);
    assert.equal(result.profiles, profiles);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["invalid-enabled"]
    );
  });

  it("reports invalid shortcut accelerators with an injectable validator", () => {
    const result = validateProfilePreferences([profile()], {
      isShortcutAcceleratorValid: () => false,
    });

    assert.equal(result.valid, false);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["invalid-shortcut-accelerator"]
    );
    assert.deepEqual(
      result.errors.map((error) => ({
        field: error.field,
        profileId: error.profileId,
        value: error.value,
      })),
      [{ field: "shortcut", profileId: "p_valid", value: "<Super>v" }]
    );
  });

  it("treats shortcut validator exceptions as invalid accelerators", () => {
    const result = validateProfilePreferences([profile()], {
      isShortcutAcceleratorValid() {
        throw new Error("parser failed");
      },
    });

    assert.equal(result.valid, false);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["invalid-shortcut-accelerator"]
    );
  });

  it("does not call the shortcut validator for missing or non-string shortcuts", () => {
    const calls = [];
    const result = validateProfilePreferences(
      [
        profile({ shortcut: "" }),
        {
          id: "p_number",
          appId: "number.desktop",
          shortcut: 7,
          enabled: true,
        },
      ],
      {
        isShortcutAcceleratorValid(shortcut) {
          calls.push(shortcut);
          return true;
        },
      }
    );

    assert.deepEqual(calls, []);
    assert.equal(result.valid, false);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["missing-shortcut", "invalid-field-type"]
    );
  });

  it("maps validation codes to readable non-code messages", () => {
    const messageMap = new Map([
      ["duplicate-app", "Each profile must use a different application."],
      ["invalid-shortcut-accelerator", "Choose a valid keyboard shortcut."],
    ]);
    const body = formatProfileValidationErrors(
      [
        { code: "duplicate-app" },
        { code: "invalid-shortcut-accelerator" },
        { code: "unknown-code" },
      ],
      messageMap,
      "Profile validation failed."
    );

    assert.equal(
      body,
      "Each profile must use a different application.\n" +
        "Choose a valid keyboard shortcut.\n" +
        "Profile validation failed."
    );
    assert.equal(body.includes("duplicate-app"), false);
    assert.equal(body.includes("invalid-shortcut-accelerator"), false);
  });

  it("distinguishes an empty profile list from malformed stored JSON", () => {
    const warnings = [];
    const loadProfilesForPreferences =
      preferencesValidation.loadProfilesForPreferences;

    assert.equal(typeof loadProfilesForPreferences, "function");

    const emptyResult = loadProfilesForPreferences("[]", {
      warn: (message) => warnings.push(message),
    });
    const malformedResult = loadProfilesForPreferences("{not json", {
      warn: (message) => warnings.push(message),
    });

    assert.deepEqual(emptyResult, {
      profiles: [],
      loadErrors: [],
      validRaw: true,
    });
    assert.equal(malformedResult.validRaw, false);
    assert.deepEqual(malformedResult.profiles, []);
    assert.deepEqual(
      malformedResult.loadErrors.map((error) => error.code),
      ["invalid-profiles-json"]
    );
    assert.equal(warnings.length, 1);
  });

  it("reports non-array stored JSON as a raw profile load failure", () => {
    const loadProfilesForPreferences =
      preferencesValidation.loadProfilesForPreferences;

    assert.equal(typeof loadProfilesForPreferences, "function");

    const result = loadProfilesForPreferences('{"profiles":[]}', {});

    assert.equal(result.validRaw, false);
    assert.deepEqual(result.profiles, []);
    assert.deepEqual(
      result.loadErrors.map((error) => error.code),
      ["invalid-profiles"]
    );
  });

  it("builds delete candidates by row index without deleting every empty-id row", () => {
    const buildProfileDeleteCandidateByIndex =
      preferencesValidation.buildProfileDeleteCandidateByIndex;

    assert.equal(typeof buildProfileDeleteCandidateByIndex, "function");

    const profiles = [
      profile({ id: "", appId: "first.desktop", shortcut: "<Super>1" }),
      profile({ id: "", appId: "second.desktop", shortcut: "<Super>2" }),
    ];
    const result = buildProfileDeleteCandidateByIndex(profiles, 0);

    assert.notEqual(result.profiles, profiles);
    assert.deepEqual(
      result.profiles.map((currentProfile) => currentProfile.appId),
      ["second.desktop"]
    );
  });

  it("replaces by original row index so editing can repair a missing id", () => {
    const buildProfileSaveCandidate =
      preferencesValidation.buildProfileSaveCandidate;

    assert.equal(typeof buildProfileSaveCandidate, "function");

    const profiles = [
      profile({ id: "", appId: "repair.desktop", shortcut: "<Super>r" }),
    ];
    const repairedProfile = normalizeProfileForPreferencesEdit(profiles[0]);
    const result = buildProfileSaveCandidate(profiles, repairedProfile, {
      isNew: false,
      originalIndex: 0,
      originalId: "",
      originalProfile: profiles[0],
    });

    assert.equal(result.valid, true);
    assert.match(repairedProfile.id, /^p_/);
    assert.deepEqual(
      result.profiles.map((currentProfile) => currentProfile.id),
      [repairedProfile.id]
    );
  });

  it("merges saved profiles into the latest list instead of a stale editor snapshot", () => {
    const buildProfileSaveCandidate =
      preferencesValidation.buildProfileSaveCandidate;

    assert.equal(typeof buildProfileSaveCandidate, "function");

    const latestProfiles = [
      profile({ id: "p_one", appId: "one.desktop", shortcut: "<Super>1" }),
      profile({ id: "p_two", appId: "two.desktop", shortcut: "<Super>2" }),
      profile({
        id: "p_external",
        appId: "external.desktop",
        shortcut: "<Super>e",
      }),
    ];
    const savedProfile = profile({
      id: "p_one",
      appId: "one.desktop",
      shortcut: "<Super>3",
    });
    const result = buildProfileSaveCandidate(latestProfiles, savedProfile, {
      isNew: false,
      originalIndex: 0,
      originalId: "p_one",
    });

    assert.equal(result.valid, true);
    assert.deepEqual(
      result.profiles.map((currentProfile) => currentProfile.id),
      ["p_one", "p_two", "p_external"]
    );
    assert.equal(result.profiles[0].shortcut, "<Super>3");
    assert.equal(result.profiles[2], latestProfiles[2]);
  });

  it("updates by original id when external changes move the edited row", () => {
    const buildProfileSaveCandidate =
      preferencesValidation.buildProfileSaveCandidate;

    assert.equal(typeof buildProfileSaveCandidate, "function");

    const latestProfiles = [
      profile({
        id: "p_external",
        appId: "external.desktop",
        shortcut: "<Super>e",
      }),
      profile({ id: "p_one", appId: "one.desktop", shortcut: "<Super>1" }),
      profile({ id: "p_two", appId: "two.desktop", shortcut: "<Super>2" }),
    ];
    const savedProfile = profile({
      id: "p_one",
      appId: "one.desktop",
      shortcut: "<Super>3",
    });
    const result = buildProfileSaveCandidate(latestProfiles, savedProfile, {
      isNew: false,
      originalIndex: 0,
      originalId: "p_one",
    });

    assert.equal(result.valid, true);
    assert.deepEqual(
      result.profiles.map((currentProfile) => currentProfile.id),
      ["p_external", "p_one", "p_two"]
    );
    assert.equal(result.profiles[0], latestProfiles[0]);
    assert.equal(result.profiles[1].shortcut, "<Super>3");
  });

  it("fails closed when the edited profile was deleted before save", () => {
    const buildProfileSaveCandidate =
      preferencesValidation.buildProfileSaveCandidate;

    assert.equal(typeof buildProfileSaveCandidate, "function");

    const latestProfiles = [
      profile({ id: "p_other", appId: "other.desktop", shortcut: "<Super>o" }),
    ];
    const savedProfile = profile({
      id: "p_one",
      appId: "one.desktop",
      shortcut: "<Super>1",
    });
    const result = buildProfileSaveCandidate(latestProfiles, savedProfile, {
      isNew: false,
      originalIndex: 0,
      originalId: "p_one",
    });

    assert.equal(result.valid, false);
    assert.equal(result.shouldWrite, false);
    assert.equal(result.profiles, latestProfiles);
    assert.deepEqual(
      result.errors.map((error) => error.code),
      ["profile-changed"]
    );
    assert.deepEqual(
      result.profiles.map((currentProfile) => currentProfile.id),
      ["p_other"]
    );
  });

  it("merges independent edits to the same profile, retaining new fields and zero values", () => {
    const original = profile();
    const latest = { ...original, enabled: false, future: { color: "cyan" },
      window: { ...original.window, horizontalSize: 72, futureSetting: true } };
    const draft = { ...original, window: { ...original.window, animationTime: 0 } };
    const result = preferencesValidation.buildProfileSaveCandidate([latest], draft, {
      isNew: false, originalId: original.id, originalProfile: original,
    });
    assert.equal(result.valid, true);
    assert.deepEqual(result.profiles[0], {
      ...latest, window: { ...latest.window, animationTime: 0 },
    });
    assert.equal(latest.window.animationTime, 250);
  });

  it("rejects divergent field edits but accepts editors converging on the same value", () => {
    const original = profile();
    const latest = [{ ...original, shortcut: "F9" }];
    const save = shortcut => preferencesValidation.buildProfileSaveCandidate(
      latest, { ...original, shortcut },
      { isNew: false, originalId: original.id, originalProfile: original }
    );
    const conflict = save("F10");
    assert.equal(conflict.shouldWrite, false);
    assert.equal(conflict.profiles, latest);
    assert.equal(conflict.errors[0].code, "profile-changed");
    assert.equal(save("F9").valid, true);
  });
});
