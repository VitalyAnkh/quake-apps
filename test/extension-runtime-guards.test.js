/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHotkeyRuntimeReady } from "../src/extension-runtime-guards.js";

function readyRuntime(overrides = {}) {
  return {
    _isEnabled: true,
    _isDisposed: false,
    _profilesById: new Map(),
    _quakeModesByProfileId: new Map(),
    _appSystem: {},
    _patchCoordinator: {},
    ...overrides,
  };
}

describe("extension runtime guards", () => {
  it("allows hotkeys only while enabled and undisposed", () => {
    assert.equal(isHotkeyRuntimeReady(readyRuntime()), true);
    assert.equal(isHotkeyRuntimeReady(readyRuntime({ _isEnabled: false })), false);
    assert.equal(isHotkeyRuntimeReady(readyRuntime({ _isDisposed: true })), false);
  });

  it("blocks stale hotkeys when required runtime fields were cleared", () => {
    assert.equal(
      isHotkeyRuntimeReady(readyRuntime({ _profilesById: null })),
      false
    );
    assert.equal(
      isHotkeyRuntimeReady(readyRuntime({ _quakeModesByProfileId: null })),
      false
    );
    assert.equal(isHotkeyRuntimeReady(readyRuntime({ _appSystem: null })), false);
    assert.equal(
      isHotkeyRuntimeReady(readyRuntime({ _patchCoordinator: null })),
      false
    );
  });
});
