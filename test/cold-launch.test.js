/* SPDX-License-Identifier: LGPL-3.0-or-later */
/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { selectNewWindow } from "../src/window-selection.js";
import { buildLaunchCommand } from "../src/launch-command.js";
import { ClientRegistry } from "../src/client-registry.js";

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

function fixture(launchArgs = "", clients = new ClientRegistry([], () => {})) {
    const app = signals();
    const wm = signals();
    const display = signals();
    const win = {
        ...signals(),
        get_compositor_private: () => null,
        get_window_type: () => 1,
        get_transient_for: () => null,
        get_pid: () => 123,
        located_on_workspace: () => true,
        has_focus: () => true,
        stick() {},
    };
    const actor = { is_mapped: () => false };
    let windows = [];
    let timer = null;
    const calls = [];
    app.get_windows = () => [...windows];
    app.state = "stopped";
    app.get_name = () => "Test Terminal";
    app.activate = () => calls.push("desktop");
    app.get_app_info = () => ({ get_string: () => "app %U" });
    const globals = {
        PACKAGE_VERSION: "51",
        selectNewWindow,
        buildLaunchCommand,
        Shell: {
            Global: { get: () => ({
                window_manager: wm, display,
                workspace_manager: { get_active_workspace: () => ({}) },
            }) },
            AppState: { STOPPED: "stopped", STARTING: "starting", RUNNING: "running" },
        },
        Main: { messageTray: { add() {} } },
        MessageTray: {
            getSystemSource: () => ({ addNotification: () => calls.push("notify") }),
            Notification: class {
                connect(_name, fn) { this.onDestroy = fn; }
                addAction(_label, fn) { this.action = fn; }
                destroy() { this.onDestroy(); }
            },
        },
        _: text => text,
        Meta: { WindowType: { NORMAL: 1 } },
        GLib: {
            file_get_contents: () => [true, Buffer.from(`123 (app (1)) S ${"0 ".repeat(18)}9012 0`)],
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
        _profile: { id: "p_test", appId: "test.desktop", launchArgs },
        _clients: clients,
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
        globals,
        app,
        wm,
        win,
        actor,
        calls,
        associate(...list) {
            windows = list.length ? list : [win];
            app.emit("windows-changed");
        },
        withdraw() {
            windows = [];
            win.emit("unmanaged");
            app.emit("windows-changed");
        },
        processExited() {
            globals.GLib.file_get_contents = () => { throw new Error("no process"); };
        },
        pidReused() {
            globals.GLib.file_get_contents = () => [true, Buffer.from(`123 (app) S ${"0 ".repeat(18)}9910 0`)];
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
    for (const state of ["minimized", "other workspace", "already mapped"]) {
        it(`reuses a normal, ${state} window instead of requesting a new one`, async () => {
            const ctx = fixture();
            ctx.app.state = "running";
            ctx.map();
            ctx.win.minimized = state === "minimized";
            ctx.win.located_on_workspace = () => state !== "other workspace";
            ctx.actor.is_mapped = () => state === "already mapped";
            const dialog = { ...ctx.win, get_transient_for: () => ctx.win };
            const other = { ...ctx.win };
            ctx.associate(dialog, ctx.win, other);
            await ctx.mode.toggle();
            assert.equal(ctx.mode.appWindow, ctx.win);
            assert.deepEqual(ctx.calls, ["show"]);
            ctx.checkClean();
        });
    }
    it("waits for another launch to map and coalesces repeated toggles", async () => {
        const ctx = fixture();
        ctx.app.state = "starting";
        const ready = ctx.mode.toggle();
        await ctx.mode.toggle();
        ctx.associate();
        ctx.map();
        await ready;
        assert.deepEqual(ctx.calls, ["show"]);
        ctx.checkClean();
    });
    it("detects a withdrawn live client even when Shell calls the app stopped", async () => {
        const ctx = fixture();
        const ready = ctx.mode.toggle();
        ctx.associate();
        ctx.map();
        await ready;
        ctx.withdraw();
        await ctx.mode.toggle();
        assert.deepEqual(ctx.calls, ["desktop", "show", "notify"]);
        ctx.actor.is_mapped = () => true;
        ctx.associate();
        await ctx.mode.toggle();
        assert.deepEqual(ctx.calls, ["desktop", "show", "notify", "show"]);
        ctx.checkClean();
    });
    it("guards a withdrawn client after re-enabling with a new registry", async () => {
        let snapshot;
        const ctx = fixture("", new ClientRegistry([], rows => { snapshot = rows; }));
        const first = ctx.mode.toggle();
        ctx.associate();
        ctx.map();
        await first;
        ctx.withdraw();
        ctx.mode.destroy();
        assert.deepEqual(snapshot, [["p_test", "test.desktop", 123, "9012"]]);
        const again = fixture("", new ClientRegistry(snapshot, () => {}));
        await again.mode.toggle();
        assert.deepEqual(again.calls, ["notify"]);
        again.checkClean();
    });
    it("offers one opt-in launch, but prefers a window that returns before approval", async () => {
        const ctx = fixture("", new ClientRegistry([["p_test", "test.desktop", 123, "9012"]], () => {}));
        await ctx.mode.toggle();
        await ctx.mode.toggle();
        assert.deepEqual(ctx.calls, ["notify"]);
        const notice = ctx.mode._resumeNotice;
        ctx.map();
        ctx.actor.is_mapped = () => true;
        ctx.associate();
        notice.action();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(ctx.calls, ["notify", "show"]);
        assert.equal(ctx.mode.appWindow, ctx.win);
        ctx.checkClean();
    });
    it("allows one explicit launch and invalidates the old action on disable", async () => {
        const ctx = fixture("", new ClientRegistry([["p_test", "test.desktop", 123, "9012"]], () => {}));
        await ctx.mode.toggle();
        const notice = ctx.mode._resumeNotice;
        notice.action();
        notice.action();
        assert.deepEqual(ctx.calls, ["notify", "desktop"]);
        ctx.mode.destroy();
        ctx.checkClean();
        notice.action();
        assert.deepEqual(ctx.calls, ["notify", "desktop"]);
    });
    it("disposes a pending GNOME 45 prompt and rejects a stale activation", async () => {
        const ctx = fixture("", new ClientRegistry([["p_test", "test.desktop", 123, "9012"]], () => {}));
        const tray = ctx.globals.MessageTray;
        delete tray.getSystemSource;
        tray.SystemNotificationSource = class {
            showNotification(notice) { ctx.calls.push(notice.transient); }
        };
        tray.Notification.prototype.setTransient = function (value) { this.transient = value; };
        await ctx.mode.toggle();
        const notice = ctx.mode._resumeNotice;
        ctx.mode.destroy();
        notice.action();
        assert.equal(ctx.mode._resumeNotice, null);
        assert.deepEqual(ctx.calls, [true]);
    });
    for (const event of ["processExited", "pidReused"]) {
        it(`permits a fresh launch after the previous client is gone (${event})`, async () => {
            const ctx = fixture();
            const first = ctx.mode.toggle();
            ctx.associate();
            ctx.map();
            await first;
            ctx.withdraw();
            ctx[event]();
            const second = ctx.mode.toggle();
            ctx.associate();
            ctx.map();
            await second;
            assert.deepEqual(ctx.calls, ["desktop", "show", "desktop", "show"]);
            ctx.checkClean();
        });
    }
});
