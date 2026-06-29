/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHotkeyRuntimeReady } from "../src/extension-runtime-guards.js";

function readyRuntime(overrides = {}) {
  const runtimeGeneration = Symbol("runtime");

  return {
    _isEnabled: true,
    _isDisposed: false,
    _runtimeGeneration: runtimeGeneration,
    runtimeGeneration,
    _profilesById: new Map(),
    _quakeModesByProfileId: new Map(),
    _appSystem: {},
    _patchCoordinator: {},
    ...overrides,
  };
}

describe("extension runtime guards", () => {
  it("allows hotkeys only while enabled and undisposed", () => {
    const ready = readyRuntime();

    assert.equal(isHotkeyRuntimeReady(ready, ready.runtimeGeneration), true);

    const disabled = readyRuntime({ _isEnabled: false });
    assert.equal(
      isHotkeyRuntimeReady(disabled, disabled.runtimeGeneration),
      false
    );

    const disposed = readyRuntime({ _isDisposed: true });
    assert.equal(
      isHotkeyRuntimeReady(disposed, disposed.runtimeGeneration),
      false
    );
  });

  it("blocks stale hotkeys from a previous runtime generation", () => {
    const ready = readyRuntime();

    assert.equal(isHotkeyRuntimeReady(ready, Symbol("old-runtime")), false);
    assert.equal(isHotkeyRuntimeReady(ready, null), false);
  });

  it("blocks stale hotkeys when required runtime fields were cleared", () => {
    const withoutProfiles = readyRuntime({ _profilesById: null });
    assert.equal(
      isHotkeyRuntimeReady(withoutProfiles, withoutProfiles.runtimeGeneration),
      false
    );

    const withoutModes = readyRuntime({ _quakeModesByProfileId: null });
    assert.equal(
      isHotkeyRuntimeReady(withoutModes, withoutModes.runtimeGeneration),
      false
    );

    const withoutApps = readyRuntime({ _appSystem: null });
    assert.equal(
      isHotkeyRuntimeReady(withoutApps, withoutApps.runtimeGeneration),
      false
    );

    const withoutPatches = readyRuntime({ _patchCoordinator: null });
    assert.equal(
      isHotkeyRuntimeReady(withoutPatches, withoutPatches.runtimeGeneration),
      false
    );
  });
});
