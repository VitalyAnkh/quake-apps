// SPDX-License-Identifier: LGPL-3.0-or-later
/* eslint jsdoc/require-jsdoc: off */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const source = readFileSync("src/quake-mode.js", "utf8")
    .replace(/^import .*;$/gm, "")
    .replaceAll("export ", "");

function fixture(duration = 500) {
    const display = {};
    const skipped = new Set();
    const main = { wm: { skipNextEffect: actor => skipped.add(actor) }, activateWindow() {} };
    const Mode = new Function("PACKAGE_VERSION", "Clutter", "Main", "Shell", "Meta",
        `${source}\nreturn QuakeMode;`)("51.1", { AnimationMode: {} }, main,
        { Global: { get: () => ({ display }) } }, { WindowClientType: { WAYLAND: 1 } });
    let active = null;
    const starts = [];
    const actor = {
        translation_y: 11, height: 300,
        get_name: () => "", get_parent: () => ({ set_child_above_sibling() {} }),
        get_transition: () => active,
        remove_transition(name) {
            assert.equal(name, "translation-y");
            const old = active;
            active = null;
            old.onStopped(false);
        },
        ease(params) {
            starts.push(params);
            this.translation_y = params.translation_y;
            active = params;
            if (params.duration === 0) {
                active = null;
                params.onStopped(true);
            }
        },
    };
    const win = {
        minimized: false,
        is_ancestor_of_transient: focused => focused.parent === win,
        minimize() { this.minimized = true; },
        get_compositor_private: () => actor,
    };
    actor.meta_window = win;
    const mode = Object.assign(Object.create(Mode.prototype), {
        _app: {}, _appWindow: win, _profile: { window: { autoHide: true, animationTime: duration } },
        _windowStateRestorer: { restore() {}, clear() {} },
    });
    return { mode, win, actor, starts, display, skipped };
}

it("only requests a skipped effect when actually unminimizing", () => {
    const { mode, win, actor, skipped } = fixture(0);
    mode._showAppWithAnimationTopDown();
    assert.equal(skipped.size, 0);
    win.minimized = true;
    win.unminimize = () => {
        assert.equal(skipped.delete(actor), true);
        win.minimized = false;
    };
    mode._showAppWithAnimationTopDown();
    assert.equal(win.minimized, false);
    assert.equal(skipped.size, 0);
});

it("restores the window offset on teardown and ignores a stale completion", () => {
    const { mode, win, actor, starts } = fixture();
    mode._hideAppWithAnimationBottomUp();
    mode.destroy();
    starts[0].onStopped(true);
    assert.equal(actor.get_transition("translation-y"), null);
    assert.equal(actor.translation_y, 11);
    assert.equal(win.minimized, false);
});

it("drops an unmanaged X11 window without touching its disposed actor", () => {
    const { mode, win, actor, starts, display } = fixture();
    const app = mode._app;
    const disconnected = [];
    win.disconnect = id => disconnected.push(id);
    display.disconnect = id => disconnected.push(id);
    mode._appWindowUnmanagedId = "unmanaged";
    mode._appWindowFocusId = "focus";
    mode._registeredActor = actor;
    mode._patchCoordinator = { unregisterActor: old => assert.equal(old, actor) };
    mode._hideAppWithAnimationBottomUp();

    win.get_compositor_private = () => assert.fail("read a withdrawn window");
    actor.get_transition = () => assert.fail("read a disposed actor");
    mode._windowStateRestorer.restore = () => assert.fail("restored a withdrawn window");
    mode._onWindowUnmanaged();
    starts[0].onStopped(true);
    assert.deepEqual(disconnected, ["focus", "unmanaged"]);
    assert.equal(mode._registeredActor, null);
    assert.equal(mode._appWindow, null);
    assert.equal(mode._app, app);
    assert.equal(mode._internalState, "READY");
    assert.equal(win.minimized, false);
});

it("shows and minimizes synchronously at zero duration without leaving an offset", () => {
    const { mode, win, actor } = fixture(0);
    mode._showAppWithAnimationTopDown();
    assert.equal(actor.translation_y, 11);
    mode._hideAppWithAnimationBottomUp();
    assert.equal(win.minimized, true);
    assert.equal(actor.translation_y, 11);
    assert.equal(mode._slide, null);
});

it("shows a just-minimized window even before Mutter updates focus", async () => {
    const { mode, win } = fixture(0);
    mode._isTaskbarConfigured = true;
    mode._fitAppWindowToMainMonitor = () => {};
    win.minimized = true;
    win.has_focus = () => true;
    win.unminimize = () => { win.minimized = false; };
    await mode.toggle();
    assert.equal(win.minimized, false);
});

for (const duration of [0, 500]) {
    it(`keeps a focused transient visible and ignores already minimized windows (${duration} ms)`, () => {
        const { mode, win, starts, display } = fixture(duration);
        display.focus_window = { parent: win };
        mode._handleHideOnFocusLoss(display);
        win.minimized = true;
        display.focus_window = null;
        mode._handleHideOnFocusLoss(display);
        assert.equal(starts.length, 0);
    });
}

it("coalesces focus loss and cancels the automatic hide when focus returns", () => {
    const { mode, win, actor, starts, display } = fixture();
    display.focus_window = null;
    mode._handleHideOnFocusLoss(display);
    mode._handleHideOnFocusLoss(display);
    assert.equal(starts.length, 1);
    display.focus_window = win;
    mode._handleHideOnFocusLoss(display);
    starts[0].onStopped(true);
    assert.equal(actor.translation_y, 11);
    assert.equal(win.minimized, false);
});
