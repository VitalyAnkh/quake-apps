/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PROFILE_WINDOW,
  createDefaultProfile,
  loadProfiles,
  serializeProfiles,
} from "../src/profile-store.js";

describe("profile-store", () => {
  it("returns an empty list and diagnostic for invalid JSON", () => {
    const diagnostics = [];
    const profiles = loadProfiles("{not json", {
      warn: (message) => diagnostics.push(message),
    });

    assert.deepEqual(profiles, []);
    assert.equal(diagnostics.length, 1);
    assert.match(diagnostics[0], /Invalid profiles JSON/);
  });

  it("returns an empty list and diagnostic for non-array JSON", () => {
    const diagnostics = [];
    const profiles = loadProfiles('{"profiles": []}', {
      warn: (message) => diagnostics.push(message),
    });

    assert.deepEqual(profiles, []);
    assert.equal(diagnostics.length, 1);
    assert.match(diagnostics[0], /expected an array/);
  });

  it("normalizes missing optional fields with defaults", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        {
          id: "p_1",
          appId: "org.gnome.Nautilus.desktop",
          shortcut: "<Super>n",
        },
      ])
    );

    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].id, "p_1");
    assert.equal(profiles[0].appId, "org.gnome.Nautilus.desktop");
    assert.equal(profiles[0].shortcut, "<Super>n");
    assert.equal(profiles[0].launchArgs, "");
    assert.equal(profiles[0].enabled, true);
    assert.deepEqual(profiles[0].window, DEFAULT_PROFILE_WINDOW);
  });

  it("preserves boolean enabled values", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        {
          id: "p_disabled",
          appId: "org.example.App.desktop",
          shortcut: "<Super>d",
          enabled: false,
        },
      ])
    );

    assert.equal(profiles[0].enabled, false);
  });

  it("preserves stable ids and known future fields during normalization", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        {
          id: "p_keep",
          appId: "org.example.App.desktop",
          shortcut: "<Super>a",
          customFutureField: "kept",
          window: {
            verticalSize: 60,
            monitorMode: "current",
          },
        },
      ])
    );

    assert.equal(profiles[0].id, "p_keep");
    assert.equal(profiles[0].customFutureField, "kept");
    assert.equal(profiles[0].window.verticalSize, 60);
    assert.equal(profiles[0].window.monitorMode, "current");
    assert.equal(profiles[0].window.horizontalSize, 100);
  });

  it("normalizes non-object profiles and windows to defaults", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        null,
        "not an object",
        {
          id: "p_non_object_window",
          window: "not an object",
        },
      ])
    );

    assert.equal(profiles.length, 3);
    assert.equal(profiles[0].id, "");
    assert.equal(profiles[0].appId, "");
    assert.equal(profiles[0].enabled, true);
    assert.deepEqual(profiles[0].window, DEFAULT_PROFILE_WINDOW);
    assert.deepEqual(profiles[1].window, DEFAULT_PROFILE_WINDOW);
    assert.equal(profiles[2].id, "p_non_object_window");
    assert.deepEqual(profiles[2].window, DEFAULT_PROFILE_WINDOW);
  });

  it("normalizes array-shaped profiles and windows to defaults", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        ["leak"],
        {
          id: "p_window_array",
          appId: "a.desktop",
          shortcut: "<Super>a",
          window: ["wleak"],
        },
      ])
    );

    assert.equal(profiles.length, 2);
    assert.equal(Object.hasOwn(profiles[0], "0"), false);
    assert.equal(profiles[0].id, "");
    assert.equal(profiles[0].appId, "");
    assert.equal(profiles[0].shortcut, "");
    assert.equal(profiles[0].launchArgs, "");
    assert.equal(profiles[0].enabled, true);
    assert.deepEqual(profiles[0].window, DEFAULT_PROFILE_WINDOW);

    assert.equal(profiles[1].id, "p_window_array");
    assert.equal(profiles[1].appId, "a.desktop");
    assert.equal(profiles[1].shortcut, "<Super>a");
    assert.equal(Object.hasOwn(profiles[1].window, "0"), false);
    assert.deepEqual(profiles[1].window, DEFAULT_PROFILE_WINDOW);
  });

  it("falls back to the default monitor mode for invalid values", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        {
          id: "p_invalid_monitor",
          window: {
            monitorMode: "sideways",
          },
        },
      ])
    );

    assert.equal(
      profiles[0].window.monitorMode,
      DEFAULT_PROFILE_WINDOW.monitorMode
    );
  });

  it("preserves explicit invalid profile enabled values for validation", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        {
          id: "p_invalid_booleans",
          enabled: "yes",
          window: {
            autoHide: "false",
            alwaysOnTop: 1,
            skipTaskbar: null,
          },
        },
      ])
    );

    assert.equal(profiles[0].enabled, "yes");
    assert.equal(profiles[0].window.autoHide, DEFAULT_PROFILE_WINDOW.autoHide);
    assert.equal(
      profiles[0].window.alwaysOnTop,
      DEFAULT_PROFILE_WINDOW.alwaysOnTop
    );
    assert.equal(
      profiles[0].window.skipTaskbar,
      DEFAULT_PROFILE_WINDOW.skipTaskbar
    );
  });

  it("clamps integer window fields to their supported ranges", () => {
    const profiles = loadProfiles(
      JSON.stringify([
        {
          id: "p_clamped_window",
          window: {
            verticalSize: 9,
            horizontalSize: 101,
            animationTime: 501,
          },
        },
      ])
    );

    assert.equal(profiles[0].window.verticalSize, 10);
    assert.equal(profiles[0].window.horizontalSize, 100);
    assert.equal(profiles[0].window.animationTime, 500);
  });

  it("creates a default profile from null and non-object overrides", () => {
    const fromNull = createDefaultProfile(null);
    const fromString = createDefaultProfile("not an object");

    assert.match(fromNull.id, /^p_/);
    assert.equal(fromNull.appId, "");
    assert.deepEqual(fromNull.window, DEFAULT_PROFILE_WINDOW);
    assert.match(fromString.id, /^p_/);
    assert.deepEqual(fromString.window, DEFAULT_PROFILE_WINDOW);
  });

  it("serializes normalized profiles as formatted JSON", () => {
    const profile = createDefaultProfile({
      id: "p_roundtrip",
      appId: "org.example.App.desktop",
      shortcut: "<Super>r",
    });
    const raw = serializeProfiles([profile]);
    const profiles = loadProfiles(raw);

    assert.match(raw, /\n {8}"id": "p_roundtrip"/);
    assert.deepEqual(profiles, [profile]);
  });
});
