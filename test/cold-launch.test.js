/* SPDX-License-Identifier: LGPL-3.0-or-later */
/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { selectNewWindow } from "../src/window-selection.js";
import { buildLaunchCommand } from "../src/launch-command.js";

const source = readFileSync(
    new URL("../src/quake-mode.js", import.meta.url),
    "utf8"
)
    .replace(/^import .*;$/gm, "")
    .replaceAll("export ", "");

function signals() {
    const handlers = new Map();
    return {
        handlers,
        connect: (name, fn) => {
            handlers.set(name, fn);
            return name;
        },
        disconnect: (name) => handlers.delete(name),
        emit(name, ...args) {
            handlers.get(name)?.(this, ...args);
        },
    };
}

function fixture(launchArgs = "") {
    const app = signals();
    const wm = signals();
    const display = signals();
    const win = {
        ...signals(),
        get_compositor_private: () => null,
        get_window_type: () => 1,
        has_focus: () => true,
        stick() {},
    };
    const actor = { set_name() {}, is_mapped: () => false, get_name: () => "" };
    let windows = [];
    let timer = null;
    const calls = [];
    app.get_windows = () => [...windows];
    app.open_new_window = () => calls.push("desktop");
    app.get_app_info = () => ({ get_string: () => "app %U" });
    const globals = {
        PACKAGE_VERSION: "51",
        selectNewWindow,
        buildLaunchCommand,
        Shell: { Global: { get: () => ({ window_manager: wm, display }) } },
        Meta: { WindowType: { NORMAL: 1 } },
        GLib: {
            timeout_add_seconds: (_p, _s, cb) => {
                timer = cb;
                return 1;
            },
            Source: {
                remove: () => {
                    timer = null;
                },
            },
            shell_parse_argv: (cmd) => [true, cmd.split(" ")],
        },
        Gio: {
            SubprocessFlags: { NONE: 0 },
            Subprocess: { new: (argv) => calls.push(argv) },
        },
    };
    const Mode = new Function(
        ...Object.keys(globals),
        `${source}\nreturn QuakeMode;`
    )(...Object.values(globals));
    const mode = Object.assign(Object.create(Mode.prototype), {
        _app: app,
        _profile: { launchArgs },
        _actorName: "test",
        _windowStateRestorer: {
            recordBeforeStick() {},
            recordStickMutation() {},
            restore() {},
            clear() {},
        },
        _configureSkipTaskbarProperty() {},
        _handleAlwaysOnTop() {},
        _fitAppWindowToMainMonitor() {},
        _showAppWithAnimationTopDown: () => calls.push("show"),
        _hideAppWithAnimationBottomUp: () => calls.push("hide"),
    });
    return {
        mode,
        app,
        wm,
        win,
        actor,
        calls,
        associate() {
            windows = [win];
            app.emit("windows-changed");
        },
        map() {
            win.get_compositor_private = () => actor;
            wm.emit("map", actor);
        },
        expire() {
            const cb = timer;
            timer = null;
            cb();
        },
        checkClean() {
            assert.equal(app.handlers.size, 0);
            assert.equal(wm.handlers.size, 0);
            assert.equal(timer, null);
        },
    };
}

describe("cold launch", () => {
    for (const order of [
        ["associate", "map"],
        ["map", "associate"],
    ]) {
        it(`shows the focused new window once when signals arrive as ${order.join(", ")}`, async () => {
            const ctx = fixture();
            const ready = ctx.mode.toggle();
            ctx.wm.emit("map", {});
            for (const signal of order) ctx[signal]();
            await ready;
            assert.deepEqual(ctx.calls, ["desktop", "show"]);
            ctx.checkClean();
            await ctx.mode.toggle();
            assert.deepEqual(ctx.calls, ["desktop", "show", "hide"]);
        });
    }
    it("does not take over an existing window, and releases both listeners after timeout", async () => {
        const ctx = fixture("--new-window");
        ctx.associate();
        const ready = ctx.mode._launchAppWindow();
        ctx.map();
        ctx.expire();
        await assert.rejects(ready, /Timed out/);
        ctx.checkClean();
        assert.deepEqual(ctx.calls, [["app", "--new-window"]]);
    });
    it("stops waiting immediately on disable without touching the application", async () => {
        const ctx = fixture();
        const ready = ctx.mode._launchAppWindow();
        ctx.mode.destroy();
        ctx.checkClean();
        await assert.rejects(ready, /cancelled/);
        ctx.associate();
        ctx.map();
        assert.deepEqual(ctx.calls, ["desktop"]);
    });
});
