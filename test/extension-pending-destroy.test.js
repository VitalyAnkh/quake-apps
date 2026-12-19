/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { ClientRegistry } from "../src/client-registry.js";
import { PendingProfileActions } from "../src/pending-profile-actions.js";
import { diffProfiles } from "../src/profile-diff.js";

function loadExtensionClass(shell = {}) {
  const sourceUrl = new URL("../src/extension.js", import.meta.url);
  const source = readFileSync(sourceUrl, "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace(
      "export default class QuakeAppsExtension",
      "class QuakeAppsExtension"
    );
  const compile = new Function(
    "Meta",
    "Shell",
    "Extension",
    "_",
    "Main",
    "isHotkeyRuntimeReady",
    "PendingProfileActions",
    "ProfileBindingController",
    "diffProfiles",
    "loadProfiles",
    "getValidRuntimeProfiles",
    "validateProfiles",
    "QuakeMode",
    "ShellPatchCoordinator",
    "ClientRegistry",
    "GLib",
    `${source}\nreturn QuakeAppsExtension;`
  );

  return compile(
    {
      KeyBindingFlags: { IGNORE_AUTOREPEAT: 1 },
      KeyBindingAction: { NONE: 0 },
    },
    {
      ActionMode: { NORMAL: 1, OVERVIEW: 2, POPUP: 4 },
      AppSystem: { get_default: () => ({}) },
      Global: { get: () => shell },
    },
    class Extension {},
    (message) => message,
    { notify() {}, wm: {} },
    () => true,
    PendingProfileActions,
    class ProfileBindingController {
      retryPendingBindingRemovals() {}
      clearProfileShortcutSlots() {}
    },
    diffProfiles,
    () => [],
    (profiles) => profiles,
    () => ({ errors: [], valid: true }),
    FakeQuakeMode,
    class ShellPatchCoordinator {
      install() {}
      uninstall() {}
    },
    ClientRegistry,
    { Variant: class {
      constructor(_type, rows) { this.deepUnpack = () => rows; }
    } }
  );
}

class FakeQuakeMode {
  static LIFECYCLE = {
    CREATED_ACTOR: "created-actor",
    DEAD: "dead",
    STARTING: "starting",
  };

  static instances = [];

  constructor(app, runtimeProfile, patchCoordinator) {
    this.app = app;
    this.profile = runtimeProfile;
    this.patchCoordinator = patchCoordinator;
    this.toggleCalls = 0;
    this._internalState = "ready";
    FakeQuakeMode.instances.push(this);
  }

  toggle() {
    this.toggleCalls += 1;
  }
}

function createTrackedMode(destroyErrors = []) {
  return {
    destroyCalls: 0,
    toggleCalls: 0,
    _internalState: "ready",
    destroy() {
      this.destroyCalls += 1;

      const error = destroyErrors.shift();
      if (error) {
        throw error;
      }
    },
    toggle() {
      this.toggleCalls += 1;
    },
  };
}

function createExtension(overrides = {}) {
  const ExtensionClass = loadExtensionClass();
  const extension = Object.create(ExtensionClass.prototype);
  const runtimeGeneration = Symbol("runtime");

  return {
    extension: Object.assign(extension, {
      _appSystem: { lookup_app: (appId) => ({ appId }) },
      _bindingController: {
        includeMissingRegistrationActions: (actions) => actions,
        sweepProfileShortcutSlots() {},
      },
      _isDisposed: false,
      _isEnabled: true,
      _patchCoordinator: {},
      _pendingDestroyQuakeModesByProfileId: new Map(),
      _pendingProfileActions: new PendingProfileActions(),
      _profileSlots: new Map(),
      _profiles: [],
      _profilesById: new Map(),
      _quakeModesByProfileId: new Map(),
      _runtimeGeneration: runtimeGeneration,
      ...overrides,
    }),
    runtimeGeneration,
  };
}

function profile(overrides = {}) {
  return {
    appId: "org.example.Old.desktop",
    enabled: true,
    id: "p_task8",
    launchArgs: "",
    shortcut: "<Super>q",
    window: {},
    ...overrides,
  };
}

it("hands off new and cleared identities before Shell finishes saving", () => {
    let stored = null;
    let pending = null;
    const Extension = loadExtensionClass({
        get_runtime_state: () => stored,
        set_runtime_state: (_key, value) => { pending = value; },
    });
    const ext = new Extension();
    ext.getSettings = () => ({ connect: () => 1, disconnect() {} });
    ext._reloadProfiles = () => {};
    const app = profile();
    const identity = { pid: 123, start: "456" };
    ext.enable();
    ext._clients.remember(app, identity);
    ext.disable();
    assert.equal(ext._clients, null);
    ext.enable();
    assert.deepEqual(ext._clients.lookup(app), { ...identity, appId: app.appId });

    stored = pending;
    const fresh = new Extension();
    fresh.getSettings = ext.getSettings;
    fresh._reloadProfiles = ext._reloadProfiles;
    fresh.enable();
    assert.equal(fresh._clients.lookup(app).pid, identity.pid);
    fresh.disable();

    ext._clients.remember(app, null);
    ext.disable();
    ext.enable();
    assert.equal(ext._clients.lookup(app), null);
    ext.disable();
});

async function withMutedConsoleWarn(callback) {
  const originalWarn = console.warn;

  console.warn = () => {};

  try {
    await callback();
  } finally {
    console.warn = originalWarn;
  }
}

describe("extension pending destroy modes", () => {
  it("removes a mode from the active registry before destroy can fail", () => {
    const profileId = "p_fail_destroy";
    const mode = createTrackedMode([new Error("destroy failed")]);
    const { extension } = createExtension({
      _quakeModesByProfileId: new Map([[profileId, mode]]),
    });

    assert.throws(
      () => extension._destroyQuakeMode(profileId),
      /destroy failed/
    );

    assert.equal(extension._quakeModesByProfileId.has(profileId), false);
    assert.equal(
      extension._pendingDestroyQuakeModesByProfileId.get(profileId),
      mode
    );
    assert.equal(mode.destroyCalls, 1);
  });

  it("keeps a failed destroy handle retryable and clears it after retry success", () => {
    const profileId = "p_retry_destroy";
    const mode = createTrackedMode([new Error("destroy failed once")]);
    const { extension } = createExtension({
      _quakeModesByProfileId: new Map([[profileId, mode]]),
    });

    assert.throws(
      () => extension._destroyQuakeMode(profileId),
      /destroy failed once/
    );
    assert.equal(
      extension._pendingDestroyQuakeModesByProfileId.get(profileId),
      mode
    );

    extension._destroyQuakeMode(profileId);

    assert.equal(mode.destroyCalls, 2);
    assert.equal(extension._quakeModesByProfileId.has(profileId), false);
    assert.equal(
      extension._pendingDestroyQuakeModesByProfileId.has(profileId),
      false
    );
  });

  it("does not toggle the old mode when hotkey fires while destroy is pending", async () => {
    FakeQuakeMode.instances = [];
    const profileId = "p_hotkey_pending_destroy";
    const oldProfile = profile({ id: profileId });
    const nextProfile = profile({
      appId: "org.example.New.desktop",
      id: profileId,
    });
    const oldMode = createTrackedMode([
      new Error("destroy still failing"),
      new Error("destroy still failing"),
    ]);
    const { extension, runtimeGeneration } = createExtension({
      _profiles: [oldProfile],
      _profilesById: new Map([[profileId, oldProfile]]),
      _quakeModesByProfileId: new Map([[profileId, oldMode]]),
    });
    extension._loadProfilesFromSettings = () => [nextProfile];

    await withMutedConsoleWarn(async () => {
      extension._reloadProfiles();
      await extension._handleProfileHotkey(
        profileId,
        runtimeGeneration,
        "quake-apps-profile-shortcut-0",
        Symbol("binding")
      );
    });

    assert.equal(oldMode.destroyCalls, 2);
    assert.equal(oldMode.toggleCalls, 0);
    assert.equal(FakeQuakeMode.instances.length, 0);
    assert.equal(extension._quakeModesByProfileId.has(profileId), false);
  });
});
