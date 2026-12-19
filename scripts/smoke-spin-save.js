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
const { isShortcutAcceleratorStringValid, openShortcutEditor } = await import(
    dir.get_child("prefs-profile-dialog.js").get_uri()
);
for (const key of ["b", "<Shift>b", "space", "Return", "<Shift>Tab", "1"]) {
    if (isShortcutAcceleratorStringValid(key)) throw new Error(`Unsafe global shortcut ${key}`);
}
for (const key of ["F8", "grave", "<Ctrl><Shift>e", "<Super>t", "<Alt>Tab", "XF86AudioPlay"]) {
    if (!isShortcutAcceleratorStringValid(key)) throw new Error(`Rejected shortcut ${key}`);
}
print("Global shortcut checks passed");
const prefs = new Preferences({ ...metadata, dir, path });
ExtensionPreferences.lookupByUUID = uuid => uuid === metadata.uuid ? prefs : null;
const settings = prefs.getSettings();
const { createDefaultProfile, serializeProfiles, loadProfiles } = await import(dir.get_child("profile-store.js").get_uri());
const profile = createDefaultProfile({
    id: "p_test", appId: "org.gnome.Calculator.desktop", shortcut: "F8",
    window: { monitorMode: "selected", monitorScreen: 2 },
});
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
    if (saved.monitorScreen !== 2) throw new Error("Lost the disconnected display");
    if (saved.horizontalSize !== width) throw new Error("Concurrent width edit was lost");
    const actual = saved.animationTime;
    if (actual !== ms) throw new Error(`Typed ${ms}, saved ${actual}`);
    print(`Saved and reloaded ${actual} ms`);
}

/** @returns {object[]} The latest persisted rows. */
function current() {
    return loadProfiles(settings.get_string("profiles"));
}

/**
 * Keep a rendered row while simulating another writer.
 *
 * @param {object} [backend] - Optional failing settings adapter.
 * @returns {Gtk.Widget[]} Widgets belonging to the original row.
 */
function firstRow(backend = settings) {
    const rows = current();
    return [...widgets(prefs._createProfileRow(parent, backend, rows, rows[0], 0))];
}

prefs._openProfileEditor(parent, settings, current()[0], 0);
const screenDialog = Gtk.Window.list_toplevels().find(win => win.transient_for === parent);
const modals = () => Gtk.Window.list_toplevels().filter(win => win.transient_for === screenDialog);
for (let i = 0; i < 12; i++) {
    openShortcutEditor(screenDialog._page, () => {
        throw new Error("Closing the shortcut prompt changed the accelerator");
    });
    const prompt = modals().find(win => win.visible);
    if (!prompt) throw new Error("No shortcut capture window");
    prompt.close();
    if (modals().length) throw new Error("Cancelled shortcut prompt was hidden instead of destroyed");
}
print("Shortcut cancellation checks passed");
if (screenDialog._monitorScreenRow.selected_item.value !== 2)
    throw new Error("Display selection lost its stored index");
screenDialog._monitorScreenRow.selected = 0;
screenDialog._saveProfile();
if (current()[0].window.monitorScreen !== 0) throw new Error("Could not select the first display");
print("Offline monitor checks passed");

const other = createDefaultProfile({ id: "other", appId: "other.desktop", shortcut: "F9" });
const combo = { ...current()[0], shortcut: "<Control><Shift>e" };
const comboRow = prefs._createProfileRow(parent, settings, [combo], combo, 0);
const [, key, modifiers] = Gtk.accelerator_parse(combo.shortcut);
const expectedLabel = Gtk.accelerator_get_label(key, modifiers);
if (comboRow.use_markup || ![...widgets(comboRow)].some(w =>
    w instanceof Gtk.Label && w.get_text().startsWith(expectedLabel)))
    throw new Error("Shortcut label was parsed as markup");
print("Shortcut label checks passed");
const missing = { ...combo, appId: "org.example.QuakeAppsUnavailable.desktop" };
if (prefs._createProfileRow(parent, settings, [missing], missing, 0).title !== "Application not found")
    throw new Error("Missing app did not render the fallback");
print("App lookup checks passed");
const toggle = firstRow().find(w => w instanceof Gtk.Switch);
const edited = current()[0];
edited.window.animationTime = 63;
settings.set_string("profiles", serializeProfiles([edited, other]));
toggle.active = false;
if (current().length !== 2 || current()[0].enabled || current()[0].window.animationTime !== 63)
    throw new Error("Switch overwrote a newer list");

const remove = firstRow().find(w => w instanceof Gtk.Button && w.icon_name === "user-trash-symbolic");
const inserted = createDefaultProfile({ id: "new", appId: "new.desktop", shortcut: "F10" });
settings.set_string("profiles", serializeProfiles([inserted, ...current()]));
remove.emit("clicked");
if (current().map(p => p.id).join() !== "new,other")
    throw new Error("Delete overwrote a concurrent insertion");
const readOnlySwitch = firstRow({
    get_string: key => settings.get_string(key),
    set_string: () => false,
}).find(w => w instanceof Gtk.Switch);
readOnlySwitch.active = false;
if (!readOnlySwitch.active || !current()[0].enabled)
    throw new Error("Switch did not roll back a rejected write");
print("Row conflict checks passed");
