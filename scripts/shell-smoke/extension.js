// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright 2026 Quake Apps contributors
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import System from "system";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

const uuid = "quake-apps@vitalyankh.github.io";
const root = GLib.getenv("QUAKE_TEST_ROOT");
const backend = GLib.getenv("QUAKE_TEST_BACKEND");

/**
 * @param {boolean} ok - Test condition.
 * @param {string} label - Failure context.
 */
function check(ok, label) {
    if (!ok) throw new Error(`${backend}: ${label}`);
}

/**
 * @param {number} ms - Delay in milliseconds.
 * @returns {Promise<void>} Resolved by the isolated Shell main loop.
 */
function wait(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

/**
 * @param {Function} condition - Probe, evaluated for up to four seconds.
 * @param {string} label - Failure context.
 * @returns {Promise<unknown>} First truthy result.
 */
async function until(condition, label) {
    for (let i = 0; i < 100; i++) {
        const result = condition();
        if (result) return result;
        await wait(40);
    }
    throw new Error(`${backend}: timeout: ${label}`);
}

/** Test-only extension. Never run this in the interactive session. */
export default class SmokeDriver extends Extension {
    /** Start only under the disposable runner. */
    enable() {
        check(root?.startsWith("/tmp/quake-smoke.") &&
            GLib.get_user_runtime_dir() === `${root}/runtime` &&
            GLib.get_user_data_dir() === `${root}/data` &&
            GLib.getenv("GSETTINGS_BACKEND") === "keyfile", "not a private test session");
        this.run().then(() => console.log("QUAKE-SMOKE PASS", backend),
            error => console.error("QUAKE-SMOKE FAIL", error, error.stack))
            .finally(() => global.context.terminate());
    }

    /** This private session exits at the end of the test. */
    disable() {}

    /** Exercise the packaged extension against real Mutter windows. */
    async run() {
        await wait(800);
        Main.overview.hide();
        await wait(400);
        const ext = await until(() => Main.extensionManager.lookup(uuid)?.stateObj, "enable");
        const profile = {
            id: "fixture", appId: "org.example.QuakeSmoke.desktop",
            shortcut: "<Control><Shift>e", enabled: true,
            window: { animationTime: 0, autoHide: true },
        };
        const settings = ext.getSettings();
        const configure = () => check(settings.set_string("profiles", JSON.stringify([profile])), "write");
        configure();
        const app = Shell.AppSystem.get_default().lookup_app(profile.appId);
        check(!!app, "test desktop file");
        const mode = () => ext._quakeModesByProfileId.get(profile.id);
        const invoke = () => {
            const binding = ext._bindingController._bindingActivationTokens.get(profile.id);
            check(!!binding, "binding");
            return ext._handleProfileHotkey(profile.id, ext._runtimeGeneration, binding.bindingName, binding.token);
        };
        const skipped = Main.wm._skippedActors.size;
        const destroying = Main.wm._destroying.size;
        const clean = () => {
            check(Main.wm._skippedActors.size === skipped, "skipped actor leak");
            check(Main.wm._destroying.size === destroying, "unfinished destruction");
            check(!ext._patchCoordinator._managedActors.size, "managed actor leak");
        };

        const runClient = async scenario => {
            profile.window.animationTime = scenario === "interrupt" ? 360 : 0;
            configure();
            const client = Gio.Subprocess.new(["gjs", "-m", `${root}/client.js`], Gio.SubprocessFlags.NONE);
            const pid = Number(client.get_identifier());
            const mapped = () => app.get_windows().find(w =>
                w.get_pid() === pid && w.get_compositor_private()?.is_mapped());
            let handler = 0;
            let interrupted = false;
            try {
                const win = await until(mapped, "client map");
                check((win.get_client_type() === Meta.WindowClientType.WAYLAND) ===
                    (backend === "wayland"), "wrong client backend");
                const actor = win.get_compositor_private();
                await wait(250);
                await invoke();
                check(mode()?.appWindow === win, "adopt original window");
                await until(() => win.has_focus(), "focus");
                await wait(profile.window.animationTime + 70);
                check(!Main.wm._skippedActors.has(actor), "spurious skip on visible actor");

                if (scenario === "cycle" || scenario === "fast") {
                    const fast = scenario === "fast";
                    for (let i = 0; i < (fast ? 4 : 100); i++) {
                        await invoke();
                        check(win.minimized, "minimize");
                        if (!fast) await wait(21);
                        await invoke();
                        check(!win.minimized, "restore");
                        if (!fast) await wait(21);
                    }
                    await until(() => win.has_focus() && actor.translation_y === 0, "position and focus");
                } else if (scenario === "interrupt") {
                    handler = global.window_manager.connect_after("destroy", (_wm, closing) => {
                        if (closing !== actor || !actor.get_transition("translation-y")) return;
                        interrupted = true;
                        actor.remove_transition("translation-y");
                    });
                } else if (scenario === "session" || scenario === "approve") {
                    client.send_signal(10);
                    await until(() => !app.get_windows().length && !mode()?.appWindow, "withdrawal");
                    await wait(220);
                    ext.disable();
                    if (scenario === "approve") {
                        // Exercise persisted state as if Shell had replaced the instance.
                        ext._clientSnapshot = null;
                    }
                    ext.enable();
                    await invoke();
                    const prompt = mode()._resumeNotice;
                    check(prompt && !app.get_windows().length, "withdrawn client protected");
                    await invoke();
                    check(mode()._resumeNotice === prompt, "duplicate prompt");
                    if (scenario === "session") {
                        client.send_signal(12);
                        const restored = await until(mapped, "remap");
                        await invoke();
                        check(mode()?.appWindow === restored && !mode()._resumeNotice &&
                            app.get_windows().length === 1, "reattach to original process");
                    } else {
                        prompt.actions[0].activate();
                        const fresh = await until(() => mode()?.appWindow, "explicit launch");
                        check(fresh.get_pid() !== pid && app.get_windows().length === 1 &&
                            !!client.get_identifier(), "explicit activation");
                        fresh.delete(global.get_current_time());
                    }
                }
            } finally {
                if (client.get_identifier()) client.send_signal(15);
                await until(() => !client.get_identifier() && !app.get_windows().length &&
                    !mode()?.appWindow, "client exit");
                await wait(450);
                if (handler) global.window_manager.disconnect(handler);
            }
            if (scenario === "interrupt") check(interrupted, "no transition to interrupt");
            clean();
        };
        const rounds = Number(GLib.getenv("QUAKE_TEST_ROUNDS") ?? 1);
        check(Number.isInteger(rounds) && rounds > 0 && rounds <= 20, "invalid repeat count");
        for (let i = 0; i < rounds; i++) await runClient("direct");
        console.log("QUAKE-SMOKE", backend, "direct closes", rounds);
        for (const scenario of ["fast", "cycle", "interrupt", "session", "approve"]) {
            await runClient(scenario);
            console.log("QUAKE-SMOKE", backend, scenario);
        }

        // A process that actually exited must not block a cold start.
        await invoke();
        check(mode()?.appWindow && app.get_windows().length === 1, "cold launch after exit");
        mode().appWindow.delete(global.get_current_time());
        await until(() => !mode()?.appWindow && !app.get_windows().length, "cold client close");
        const controller = ext._bindingController;
        const original = controller._settings;
        const notify = controller._notify;
        let writes = 0;
        try {
            controller._settings = Gio.Settings.new_full(original.settings_schema, Gio.null_settings_backend_new(), null);
            let notices = 0;
            controller._notify = () => { notices++; };
            const accepted = controller.registerProfile({ ...profile, id: "readonly" }, 9, () => {});
            check(!accepted && !controller._bindingActivationTokens.has("readonly") &&
                notices === 1, "read-only settings");
            controller._settings = {
                get_strv: key => original.get_strv(key),
                set_strv(key, value) {
                    writes++;
                    return original.set_strv(key, value);
                },
            };
            profile.window.animationTime = 175;
            configure();
            await until(() => mode()?._profile.window.animationTime === 175, "window update");
            check(writes === 0, "redundant shortcut writes");
        } finally {
            controller._settings = original;
            controller._notify = notify;
        }
        const previous = global.display.get_keybinding_action(56, 0);
        profile.shortcut = "b";
        configure();
        await until(() => !ext._registeredBindingNames.has(profile.id), "typing key rejected");
        check(global.display.get_keybinding_action(56, 0) === previous, "typing key stolen");
        console.log("QUAKE-SMOKE", backend, "bindings");
        settings.set_string("profiles", "[]");
        await wait(400);
        System.gc();
        clean();
    }
}
