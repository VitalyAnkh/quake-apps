// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright 2026 Quake Apps contributors
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import GLibUnix from "gi://GLibUnix";

if (GLib.get_user_runtime_dir() !== `${GLib.getenv("QUAKE_TEST_ROOT")}/runtime`)
    throw new Error("Only run in the disposable test session");

GLib.setenv("GDK_BACKEND", GLib.getenv("QUAKE_TEST_BACKEND"), true);
GLib.set_prgname("org.example.QuakeSmoke");
const { default: Gtk } = await import("gi://Gtk?version=4.0");
const app = new Gtk.Application({
    application_id: "org.example.QuakeSmoke",
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
app.connect("activate", () => {
    const win = new Gtk.ApplicationWindow({
        application: app, title: "Quake Smoke", default_width: 320, default_height: 240,
    });
    // Only the driver that spawned this process signals it.
    GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, 10, () => {
        win.hide();
        return GLib.SOURCE_CONTINUE;
    });
    GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, 12, () => {
        win.present();
        return GLib.SOURCE_CONTINUE;
    });
    GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
        app.quit();
        return GLib.SOURCE_REMOVE;
    });
    win.present();
});
app.run([]);
