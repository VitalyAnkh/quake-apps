/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultProfile } from "../src/profile-store.js";
import {
  buildProfileDeleteCandidate,
  buildProfileEnableToggleCandidate,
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
});
