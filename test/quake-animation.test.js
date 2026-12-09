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
    const main = { wm: { skipNextEffect() {} }, activateWindow() {} };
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
        minimize() { this.minimized = true; },
        get_compositor_private: () => actor,
    };
    actor.meta_window = win;
    const mode = Object.assign(Object.create(Mode.prototype), {
        _app: {}, _appWindow: win, _profile: { window: { autoHide: true, animationTime: duration } },
        _windowStateRestorer: { restore() {}, clear() {} },
    });
    return { mode, win, actor, starts, display };
}

it("restores the window offset on teardown and ignores a stale completion", () => {
    const { mode, win, actor, starts } = fixture();
    mode._hideAppWithAnimationBottomUp();
    mode.destroy();
    starts[0].onStopped(true);
    assert.equal(actor.get_transition("translation-y"), null);
    assert.equal(actor.translation_y, 11);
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
