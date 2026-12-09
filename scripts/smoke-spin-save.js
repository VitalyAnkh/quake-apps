// SPDX-License-Identifier: LGPL-3.0-or-later
// Run with gjs -m, an English locale, an isolated display, GSETTINGS_BACKEND=memory, and the
// Shell resource and unpacked extension directories as the two arguments.
import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Gtk from "gi://Gtk?version=4.0";
import Adw from "gi://Adw?version=1";

if (GLib.getenv("GSETTINGS_BACKEND") !== "memory")
    throw new Error("This test requires GSETTINGS_BACKEND=memory");
const [resources, path] = ARGV;
for (const file of ["gnome-shell-dbus-interfaces", "org.gnome.Shell.Extensions.src"])
    Gio.resources_register(Gio.Resource.load(`${resources}/${file}.gresource`));
Adw.init();
const { ExtensionPreferences } = await import("resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js");
const dir = Gio.File.new_for_path(path);
const metadata = JSON.parse(new TextDecoder().decode(dir.get_child("metadata.json").load_contents(null)[1]));
const { default: Preferences } = await import(dir.get_child("prefs.js").get_uri());
const prefs = new Preferences({ ...metadata, dir, path });
ExtensionPreferences.lookupByUUID = uuid => uuid === metadata.uuid ? prefs : null;
const settings = prefs.getSettings();
const { createDefaultProfile, serializeProfiles, loadProfiles } = await import(dir.get_child("profile-store.js").get_uri());
const profile = createDefaultProfile({ id: "p_test", appId: "org.gnome.Calculator.desktop", shortcut: "F8" });
settings.set_string("profiles", serializeProfiles([profile]));
const parent = new Adw.PreferencesWindow({ default_width: 800, default_height: 700 });

function* widgets(widget) {
    yield widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        yield* widgets(child);
}

for (const ms of [0, 137, 0]) {
    const profiles = loadProfiles(settings.get_string("profiles"));
    prefs._openProfileEditor(parent, settings, profiles[0], 0);
    const dialog = Gtk.Window.list_toplevels().find(win => win.transient_for === parent);
    const children = [...widgets(dialog)];
    const row = children.find(w => w instanceof Adw.SpinRow && w.title === "Animation Time");
    const save = children.find(w => w instanceof Gtk.Button && w.label === "Save Profile");
    if (row.value !== profiles[0].window.animationTime)
        throw new Error("Reopened row did not reflect the saved value");
    row.grab_focus();
    row.set_text(String(ms));
    // Simulate a second writer modifying a different window field mid-edit.
    const width = profiles[0].window.horizontalSize === 72 ? 84 : 72;
    const latest = loadProfiles(settings.get_string("profiles"));
    latest[0].window.horizontalSize = width;
    settings.set_string("profiles", serializeProfiles(latest));
    save.emit("clicked");
    const saved = loadProfiles(settings.get_string("profiles"))[0].window;
    if (saved.horizontalSize !== width) throw new Error("Concurrent width edit was lost");
    const actual = saved.animationTime;
    if (actual !== ms) throw new Error(`Typed ${ms}, saved ${actual}`);
    print(`Saved and reloaded ${actual} ms`);
}
