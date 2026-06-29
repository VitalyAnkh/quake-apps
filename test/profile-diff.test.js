/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultProfile } from "../src/profile-store.js";
import { diffProfiles } from "../src/profile-diff.js";

function profile(overrides = {}) {
  return createDefaultProfile({
    id: "p_default",
    appId: "org.example.App.desktop",
    shortcut: "<Super>a",
    ...overrides,
  });
}

function action(type, profileId) {
  return { type, profileId };
}

describe("profile-diff", () => {
  it("registers brand new enabled profiles in next profile order", () => {
    const previousProfiles = [
      profile({
        id: "p_existing",
        appId: "org.example.Existing.desktop",
        shortcut: "<Super>e",
      }),
    ];
    const nextProfiles = [
      previousProfiles[0],
      profile({
        id: "p_new_a",
        appId: "org.example.NewA.desktop",
        shortcut: "<Super>a",
      }),
      profile({
        id: "p_new_b",
        appId: "org.example.NewB.desktop",
        shortcut: "<Super>b",
      }),
    ];

    assert.deepEqual(diffProfiles(previousProfiles, nextProfiles), [
      action("register", "p_new_a"),
      action("register", "p_new_b"),
    ]);
  });

  it("unregisters and destroys deleted enabled profiles", () => {
    assert.deepEqual(diffProfiles([profile({ id: "p_deleted" })], []), [
      action("unregister", "p_deleted"),
      action("destroy", "p_deleted"),
    ]);
  });

  it("rebinds enabled profiles when only the shortcut changes", () => {
    const previousProfile = profile({ id: "p_rebind", shortcut: "<Super>a" });
    const nextProfile = profile({ id: "p_rebind", shortcut: "<Super>b" });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("rebind", "p_rebind"),
    ]);
  });

  it("destroys enabled profile windows when the app changes", () => {
    const previousProfile = profile({
      id: "p_app",
      appId: "org.example.Old.desktop",
    });
    const nextProfile = profile({
      id: "p_app",
      appId: "org.example.New.desktop",
    });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("destroy", "p_app"),
    ]);
  });

  it("destroys enabled profile windows when launch args change", () => {
    const previousProfile = profile({ id: "p_args", launchArgs: "--old" });
    const nextProfile = profile({ id: "p_args", launchArgs: "--new" });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("destroy", "p_args"),
    ]);
  });

  it("applies a window update when only window settings change", () => {
    const previousProfile = profile({
      id: "p_window",
      window: { verticalSize: 50, monitorMode: "primary" },
    });
    const nextProfile = profile({
      id: "p_window",
      window: { verticalSize: 75, monitorMode: "current" },
    });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("apply-window-update", "p_window"),
    ]);
  });

  it("treats reordered enabled profiles as two-phase slot migrations", () => {
    const previousProfiles = [
      profile({ id: "p_a", appId: "a.desktop", shortcut: "<Super>a" }),
      profile({ id: "p_b", appId: "b.desktop", shortcut: "<Super>b" }),
    ];
    const nextProfiles = [previousProfiles[1], previousProfiles[0]];

    assert.deepEqual(diffProfiles(previousProfiles, nextProfiles), [
      action("unregister", "p_a"),
      action("unregister", "p_b"),
      action("register", "p_b"),
      action("register", "p_a"),
    ]);
  });

  it("unregisters shifted profiles before registering inserted profiles in next order", () => {
    const previousProfiles = [
      profile({ id: "p_b", appId: "b.desktop", shortcut: "<Super>b" }),
    ];
    const nextProfiles = [
      profile({ id: "p_a", appId: "a.desktop", shortcut: "<Super>a" }),
      previousProfiles[0],
    ];

    assert.deepEqual(diffProfiles(previousProfiles, nextProfiles), [
      action("unregister", "p_b"),
      action("register", "p_a"),
      action("register", "p_b"),
    ]);
  });

  it("removes deleted profiles before migrating shifted survivors", () => {
    const previousProfiles = [
      profile({ id: "p_a", appId: "a.desktop", shortcut: "<Super>a" }),
      profile({ id: "p_b", appId: "b.desktop", shortcut: "<Super>b" }),
    ];
    const nextProfiles = [previousProfiles[1]];

    assert.deepEqual(diffProfiles(previousProfiles, nextProfiles), [
      action("unregister", "p_a"),
      action("destroy", "p_a"),
      action("unregister", "p_b"),
      action("register", "p_b"),
    ]);
  });

  it("keeps same-slot shortcut and app changes as rebind plus destroy", () => {
    const previousProfile = profile({
      id: "p_rebind_destroy",
      shortcut: "<Super>a",
      appId: "old.desktop",
    });
    const nextProfile = profile({
      id: "p_rebind_destroy",
      shortcut: "<Super>b",
      appId: "new.desktop",
    });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("rebind", "p_rebind_destroy"),
      action("destroy", "p_rebind_destroy"),
    ]);
  });

  it("keeps same-slot shortcut and window changes as rebind plus window update", () => {
    const previousProfile = profile({
      id: "p_rebind_window",
      shortcut: "<Super>a",
      window: { verticalSize: 50 },
    });
    const nextProfile = profile({
      id: "p_rebind_window",
      shortcut: "<Super>b",
      window: { verticalSize: 75 },
    });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("rebind", "p_rebind_window"),
      action("apply-window-update", "p_rebind_window"),
    ]);
  });

  it("uses destroy instead of window update when app and window settings both change", () => {
    const previousProfile = profile({
      id: "p_destroy_only",
      appId: "old.desktop",
      window: { verticalSize: 50 },
    });
    const nextProfile = profile({
      id: "p_destroy_only",
      appId: "new.desktop",
      window: { verticalSize: 75 },
    });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("destroy", "p_destroy_only"),
    ]);
  });

  it("treats window configs with different key order as equal", () => {
    const previousProfile = profile({ id: "p_window_order" });
    const nextProfile = {
      ...previousProfile,
      window: Object.fromEntries(
        Object.entries(previousProfile.window).toReversed()
      ),
    };

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), []);
  });

  it("skips malformed profile entries when diffing", () => {
    const nextProfile = profile({
      id: "p_safe",
      appId: "safe.desktop",
      shortcut: "<Super>s",
    });

    assert.deepEqual(diffProfiles([null], [null, nextProfile]), [
      action("register", "p_safe"),
    ]);
  });

  it("unregisters and destroys profiles that are disabled", () => {
    const previousProfile = profile({ id: "p_disable", enabled: true });
    const nextProfile = profile({ id: "p_disable", enabled: false });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("unregister", "p_disable"),
      action("destroy", "p_disable"),
    ]);
  });

  it("registers disabled profiles that become enabled", () => {
    const previousProfile = profile({ id: "p_enable", enabled: false });
    const nextProfile = profile({ id: "p_enable", enabled: true });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), [
      action("register", "p_enable"),
    ]);
  });

  it("does not emit actions for disabled profiles that remain disabled", () => {
    const previousProfile = profile({
      id: "p_disabled",
      enabled: false,
      appId: "org.example.Old.desktop",
      shortcut: "<Super>o",
      window: { verticalSize: 50 },
    });
    const nextProfile = profile({
      id: "p_disabled",
      enabled: false,
      appId: "org.example.New.desktop",
      shortcut: "<Super>n",
      window: { verticalSize: 80 },
    });

    assert.deepEqual(diffProfiles([previousProfile], [nextProfile]), []);
  });

  it("uses previous order for changes before next order for new registrations", () => {
    const previousProfiles = [
      profile({
        id: "p_delete",
        appId: "delete.desktop",
        shortcut: "<Super>d",
      }),
      profile({
        id: "p_rebind",
        appId: "rebind.desktop",
        shortcut: "<Super>r",
      }),
      profile({
        id: "p_enable",
        appId: "enable.desktop",
        shortcut: "<Super>e",
        enabled: false,
      }),
    ];
    const nextProfiles = [
      profile({ id: "p_new_b", appId: "new-b.desktop", shortcut: "<Super>b" }),
      profile({
        id: "p_rebind",
        appId: "rebind.desktop",
        shortcut: "<Super>t",
      }),
      profile({ id: "p_new_a", appId: "new-a.desktop", shortcut: "<Super>a" }),
      profile({
        id: "p_enable",
        appId: "enable.desktop",
        shortcut: "<Super>e",
        enabled: true,
      }),
    ];

    assert.deepEqual(diffProfiles(previousProfiles, nextProfiles), [
      action("unregister", "p_delete"),
      action("destroy", "p_delete"),
      action("rebind", "p_rebind"),
      action("register", "p_new_b"),
      action("register", "p_new_a"),
      action("register", "p_enable"),
    ]);
  });
});
