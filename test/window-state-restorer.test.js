/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WindowStateRestorer } from "../src/window-state-restorer.js";

function fakeWindow(overrides = {}) {
  const calls = [];
  const window = {
    _sticky: false,
    _above: false,
    calls,
    is_on_all_workspaces() {
      return this._sticky;
    },
    stick() {
      calls.push("stick");
      this._sticky = true;
    },
    unstick() {
      calls.push("unstick");
      this._sticky = false;
    },
    is_above() {
      return this._above;
    },
    make_above() {
      calls.push("make_above");
      this._above = true;
    },
    unmake_above() {
      calls.push("unmake_above");
      this._above = false;
    },
    is_skip_taskbar() {
      return false;
    },
    ...overrides,
  };

  return window;
}

describe("window state restorer", () => {
  it("unsticks a window only when this instance introduced stickiness", () => {
    const window = fakeWindow();
    const restorer = new WindowStateRestorer();

    restorer.recordBeforeStick(window);
    window.stick();
    restorer.recordStickMutation(window);
    restorer.restore(window);

    assert.equal(window._sticky, false);
    assert.deepEqual(window.calls, ["stick", "unstick"]);
  });

  it("does not unstick a window that was already sticky", () => {
    const window = fakeWindow({ _sticky: true });
    const restorer = new WindowStateRestorer();

    restorer.recordBeforeStick(window);
    window.stick();
    restorer.recordStickMutation(window);
    restorer.restore(window);

    assert.equal(window._sticky, true);
    assert.deepEqual(window.calls, ["stick"]);
  });

  it("does not unstick when the original sticky state cannot be read", () => {
    const window = fakeWindow({ is_on_all_workspaces: undefined });
    const restorer = new WindowStateRestorer();

    restorer.recordBeforeStick(window);
    window.stick();
    restorer.recordStickMutation(window);
    restorer.restore(window);

    assert.equal(window._sticky, true);
    assert.deepEqual(window.calls, ["stick"]);
  });

  it("restores above state after make_above introduces it", () => {
    const window = fakeWindow();
    const restorer = new WindowStateRestorer();

    restorer.recordBeforeAboveChange(window);
    window.make_above();
    restorer.recordAboveMutation(window);
    restorer.restore(window);

    assert.equal(window._above, false);
    assert.deepEqual(window.calls, ["make_above", "unmake_above"]);
  });

  it("restores above state after unmake_above removes a preexisting state", () => {
    const window = fakeWindow({ _above: true });
    const restorer = new WindowStateRestorer();

    restorer.recordBeforeAboveChange(window);
    window.unmake_above();
    restorer.recordAboveMutation(window);
    restorer.restore(window);

    assert.equal(window._above, true);
    assert.deepEqual(window.calls, ["unmake_above", "make_above"]);
  });

  it("deletes a skip_taskbar override installed by this instance", () => {
    const window = fakeWindow();
    const restorer = new WindowStateRestorer();

    restorer.defineSkipTaskbarOverride(window, {
      get() {
        return true;
      },
      configurable: true,
    });

    assert.equal(Object.hasOwn(window, "skip_taskbar"), true);
    assert.equal(window.skip_taskbar, true);

    restorer.restore(window);

    assert.equal(Object.hasOwn(window, "skip_taskbar"), false);
  });

  it("restores a preexisting own skip_taskbar descriptor", () => {
    const window = fakeWindow();
    Object.defineProperty(window, "skip_taskbar", {
      value: false,
      configurable: true,
    });
    const restorer = new WindowStateRestorer();

    restorer.defineSkipTaskbarOverride(window, {
      get() {
        return true;
      },
      configurable: true,
    });
    restorer.restore(window);

    assert.equal(Object.hasOwn(window, "skip_taskbar"), true);
    assert.equal(window.skip_taskbar, false);
  });

  it("continues restoration after one restore operation throws", () => {
    const warnings = [];
    const window = fakeWindow({
      unstick() {
        this.calls.push("unstick");
        throw new Error("unstick failed");
      },
    });
    const restorer = new WindowStateRestorer({
      warn: (message) => warnings.push(message),
    });

    restorer.recordBeforeStick(window);
    window.stick();
    restorer.recordStickMutation(window);
    restorer.recordBeforeAboveChange(window);
    window.make_above();
    restorer.recordAboveMutation(window);
    restorer.restore(window);

    assert.deepEqual(window.calls, ["stick", "make_above", "unstick", "unmake_above"]);
    assert.equal(window._above, false);
    assert.match(warnings[0], /unstick failed/);
  });
});
