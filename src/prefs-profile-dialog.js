/*
 * Quake Terminal for GNOME Shell 45+
 * Copyright 2025 Diego Dario
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 * If this extension breaks your desktop you get to keep all of the pieces...
 */

import Adw from 'gi://Adw';
import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import { createDefaultProfile, MONITOR_MODES } from './profile-store.js';
import {
    formatProfileValidationErrors,
    normalizeProfileForPreferencesEdit,
    validateProfilePreferences,
} from './prefs-profile-validation.js';

const GioUnix = await import('gi://GioUnix')
    .then(module => module.default)
    .catch(() => Gio);

const HORIZONTAL_ALIGNMENT_OPTIONS = Object.freeze([
    Object.freeze({ label: _('Left'), value: 0 }),
    Object.freeze({ label: _('Right'), value: 1 }),
    Object.freeze({ label: _('Center'), value: 2 }),
]);

const MONITOR_MODE_LABELS = Object.freeze({
    selected: _('Selected Display'),
    current: _('Current Display'),
    primary: _('Primary Display'),
    leftmost: _('Leftmost Display'),
    center: _('Center Display'),
    rightmost: _('Rightmost Display'),
});

const MONITOR_MODE_OPTIONS = Object.freeze(
    MONITOR_MODES.map(mode =>
        Object.freeze({ label: MONITOR_MODE_LABELS[mode], value: mode })
    )
);

const GenericObjectModel = GObject.registerClass(
    {
        Properties: {
            name: GObject.ParamSpec.string(
                'name',
                'name',
                'name',
                GObject.ParamFlags.READWRITE,
                null
            ),
            value: GObject.ParamSpec.int(
                'value',
                'value',
                'value',
                GObject.ParamFlags.READWRITE,
                0,
                100,
                0
            ),
        },
    },
    class GenericObjectModel extends GObject.Object {
        /**
         * Initializes a combo-box model item.
         *
         * @param {string} name - Display label.
         * @param {number} value - Stored numeric value.
         */
        _init(name, value) {
            super._init({ name, value });
        }
    }
);

const GenericStringObjectModel = GObject.registerClass(
    {
        Properties: {
            name: GObject.ParamSpec.string(
                'name',
                'name',
                'name',
                GObject.ParamFlags.READWRITE,
                null
            ),
            value: GObject.ParamSpec.string(
                'value',
                'value',
                'value',
                GObject.ParamFlags.READWRITE,
                null
            ),
        },
    },
    class GenericStringObjectModel extends GObject.Object {
        /**
         * Initializes a combo-box model item.
         *
         * @param {string} name - Display label.
         * @param {string} value - Stored string value.
         */
        _init(name, value) {
            super._init({ name, value });
        }
    }
);

/**
 * Checks whether a key event can be stored as a shortcut accelerator.
 *
 * @param {number | Gdk.ModifierType} mask - Accelerator modifier mask.
 * @param {number} keyval - GDK key value.
 * @returns {boolean} Whether the accelerator is valid for storage.
 */
export function isValidAccel(mask, keyval) {
    return (
        Gtk.accelerator_valid(keyval, mask) ||
        (keyval === Gdk.KEY_Tab && mask !== 0)
    );
}


/**
 * Checks whether a stored shortcut string is a valid GTK accelerator.
 *
 * @param {string} shortcut - Stored shortcut accelerator string.
 * @returns {boolean} Whether GTK can parse and accept the accelerator.
 */
export function isShortcutAcceleratorStringValid(shortcut) {
    try {
        const [parsed, keyval, modifiers] = Gtk.accelerator_parse(shortcut);

        return parsed && isValidAccel(modifiers ?? 0, keyval);
    } catch (error) {
        console.warn(`Invalid Quake Terminal shortcut accelerator: ${error}`);
        return false;
    }
}

/**
 * Creates static, translated validation messages for profile diagnostics.
 *
 * @returns {Map<string, string>} Messages by stable validation code.
 */
export function createProfileValidationMessageMap() {
    return new Map([
        ['duplicate-app', _('Each profile must use a different application.')],
        ['duplicate-shortcut', _('Each profile must use a different shortcut.')],
        ['missing-app', _('Choose an application for every profile.')],
        ['missing-shortcut', _('Choose a shortcut for every profile.')],
        [
            'missing-id',
            _('Profile data is missing an internal identifier.'),
        ],
        [
            'duplicate-id',
            _('Profile data contains duplicate internal identifiers.'),
        ],
        [
            'invalid-enabled',
            _('Profile enabled state is invalid; edit the profile before toggling it.'),
        ],
        [
            'invalid-field-type',
            _('Profile data contains an invalid field value.'),
        ],
        ['too-many-profiles', _('Too many profiles are configured.')],
        [
            'invalid-profile',
            _('Profile data contains an invalid profile entry.'),
        ],
        ['invalid-profiles', _('Profile data must be a list.')],
        [
            'invalid-shortcut-accelerator',
            _('Choose a valid keyboard shortcut.'),
        ],
    ]);
}

/**
 * Formats validation diagnostics with static translated messages.
 *
 * @param {object[]} errors - Validation diagnostics.
 * @returns {string} Message dialog body.
 */
export function getProfileValidationErrorBody(errors) {
    return formatProfileValidationErrors(
        errors,
        createProfileValidationMessageMap(),
        _('Profile validation failed')
    );
}

/**
 * Creates an app icon image, falling back to icon-missing.
 *
 * @param {Gio.AppInfo | null} app - Application info to render.
 * @returns {Gtk.Image} Icon image widget.
 */
export function getAppIconImage(app) {
    const appIconString = app?.get_icon()?.to_string() ?? 'icon-missing';

    return new Gtk.Image({
        gicon: Gio.icon_new_for_string(appIconString),
        iconSize: Gtk.IconSize.LARGE,
    });
}

/**
 * Returns the installed applications users may bind to profiles.
 *
 * @returns {Gio.AppInfo[]} Visible desktop applications sorted by name.
 */
export function getSelectableApps() {
    return Gio.app_info_get_all()
        .filter(app => app.get_id() && app.should_show())
        .sort((firstApp, secondApp) =>
            getAppDisplayName(firstApp).localeCompare(getAppDisplayName(secondApp))
        );
}

/**
 * Opens the modal shortcut capture window.
 *
 * @param {Adw.PreferencesPage | Gtk.Widget} page - Preferences page owning the editor.
 * @param {(shortcut: string) => void} onShortcut - Callback for the saved accelerator.
 * @returns {void}
 */
export function openShortcutEditor(page, onShortcut) {
    const controller = new Gtk.EventControllerKey();
    const statusPage = new Adw.StatusPage({
        description: _('Enter new shortcut for this profile'),
        icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
    });
    const toolbarView = new Adw.ToolbarView({
        content: statusPage,
    });
    const headerBar = new Adw.HeaderBar({
        title_widget: new Adw.WindowTitle({
            title: _('Set Shortcut'),
        }),
    });

    toolbarView.add_top_bar(headerBar);

    const editor = new Adw.Window({
        modal: true,
        transient_for: page.get_root(),
        hide_on_close: true,
        width_request: 400,
        height_request: 300,
        resizable: false,
        content: toolbarView,
    });

    editor.add_controller(controller);

    controller.connect('key-pressed', (_source, keyval, keycode, state) => {
        let mask = state & Gtk.accelerator_get_default_mod_mask();
        mask &= ~Gdk.ModifierType.LOCK_MASK;

        if (!mask && (keyval === Gdk.KEY_Escape || keyval === Gdk.KEY_BackSpace)) {
            editor.close();
            return Gdk.EVENT_STOP;
        }

        if (!isValidAccel(mask, keyval)) {
            return Gdk.EVENT_STOP;
        }

        onShortcut(Gtk.accelerator_name_with_keycode(null, keyval, keycode, mask));
        editor.destroy();
        return Gdk.EVENT_STOP;
    });

    editor.present();
}

/** Dialog window used for selecting applications for profile bindings. */
export const AppChooserDialog = GObject.registerClass(
    {
        Signals: { 'app-selected': { param_types: [GObject.TYPE_STRING] } },
    },
    class AppChooserDialog extends Adw.PreferencesWindow {
        /**
         * Initializes the application chooser.
         *
         * @param {Gio.AppInfo[]} apps - Applications to display.
         * @param {Adw.PreferencesWindow | Gtk.Window} parent - Parent preferences window.
         */
        _init(apps, parent) {
            super._init({
                modal: true,
                transient_for: parent,
                destroy_with_parent: false,
                search_enabled: true,
                title: _('Select Application'),
            });

            this.set_default_size(
                0.7 * parent.defaultWidth,
                0.7 * parent.defaultHeight
            );

            this._group = new Adw.PreferencesGroup();
            const page = new Adw.PreferencesPage({
                title: _('Select Application'),
                icon_name: 'application-x-executable-symbolic',
            });

            page.add(this._group);
            this.add(page);
            apps.forEach(app => this._addAppRow(app));
        }

        /**
         * Adds one app row to the chooser.
         *
         * @param {Gio.AppInfo} app - Selectable app.
         * @returns {void}
         */
        _addAppRow(app) {
            const appId = app.get_id();

            if (!appId) {
                return;
            }

            const row = new Adw.ActionRow({
                title: getAppDisplayName(app),
                subtitle: appId,
                activatable: true,
            });

            row.add_prefix(getAppIconImage(app));
            this._group.add(row);

            row.connect('activated', () => {
                this.emit('app-selected', appId);
                this.close();
            });
        }
    }
);

/** Dialog window used for creating and editing profile records. */
export const ProfileEditorDialog = GObject.registerClass(
    {
        Signals: { 'profile-saved': { param_types: [GObject.TYPE_STRING] } },
    },
    class ProfileEditorDialog extends Adw.PreferencesWindow {
        /**
         * Initializes the profile editor.
         *
         * @param {object} params - Dialog parameters.
         * @param {Adw.PreferencesWindow | Gtk.Window} params.parent - Parent window.
         * @param {object[]} params.existingProfiles - Existing profile list.
         * @param {object | null} [params.profile] - Profile to edit, or null to add.
         */
        _init({ parent, existingProfiles, profile = null }) {
            super._init({
                modal: true,
                transient_for: parent,
                destroy_with_parent: false,
                search_enabled: false,
                title: profile ? _('Edit Profile') : _('Add Profile'),
            });

            this.set_default_size(
                0.8 * parent.defaultWidth,
                0.85 * parent.defaultHeight
            );

            this._existingProfiles = cloneProfiles(existingProfiles);
            this._profile = profile
                ? normalizeProfileForPreferencesEdit(profile)
                : createDefaultProfile();
            this._profile.window = { ...this._profile.window };
            this._launchArgsRow = null;
            this._shortcutLabel = null;
            this._monitorScreenRow = null;

            this._page = new Adw.PreferencesPage({
                title: profile ? _('Edit Profile') : _('Add Profile'),
                icon_name: 'document-edit-symbolic',
            });

            this._buildApplicationGroup();
            this._buildWindowGroup();
            this._buildAdvancedGroup();
            this._buildSaveGroup();
            this.add(this._page);
        }

        /**
         * Builds application identity and shortcut rows.
         *
         * @returns {void}
         */
        _buildApplicationGroup() {
            const group = new Adw.PreferencesGroup({
                title: _('Application'),
            });

            this._appRow = new Adw.ActionRow({
                title: _('Application'),
                subtitle: this._profile.appId || _('Select Application'),
                activatable: true,
            });
            this._appIcon = getAppIconImage(getDesktopAppInfo(this._profile.appId));
            this._appRow.add_prefix(this._appIcon);
            this._appRow.connect('activated', () => this._openAppChooser());
            group.add(this._appRow);

            const shortcutRow = new Adw.ActionRow({
                title: _('Shortcut'),
                subtitle: _('Shortcut to activate this profile'),
                activatable: true,
            });

            this._shortcutLabel = new Gtk.ShortcutLabel({
                disabled_text: _('Select a shortcut'),
                accelerator: this._profile.shortcut,
                valign: Gtk.Align.CENTER,
                halign: Gtk.Align.CENTER,
            });

            shortcutRow.add_suffix(this._shortcutLabel);
            shortcutRow.set_activatable_widget(this._shortcutLabel);
            shortcutRow.connect('activated', () => {
                openShortcutEditor(this._page, shortcut => {
                    this._profile.shortcut = shortcut;
                    this._shortcutLabel.set_accelerator(shortcut);
                });
            });
            group.add(shortcutRow);

            this._page.add(group);
        }

        /**
         * Builds all profile window rows.
         *
         * @returns {void}
         */
        _buildWindowGroup() {
            const group = new Adw.PreferencesGroup({
                title: _('Window'),
            });

            group.add(
                this._createSpinRow({
                    title: _('Vertical Size'),
                    subtitle: _('Window height as a percentage of the display'),
                    field: 'verticalSize',
                    lower: 10,
                    upper: 100,
                    step: 5,
                })
            );
            group.add(
                this._createSpinRow({
                    title: _('Horizontal Size'),
                    subtitle: _('Window width as a percentage of the display'),
                    field: 'horizontalSize',
                    lower: 30,
                    upper: 100,
                    step: 5,
                })
            );
            group.add(this._createHorizontalAlignmentRow());
            group.add(this._createMonitorModeRow());
            group.add(this._createMonitorScreenRow());
            group.add(
                this._createSpinRow({
                    title: _('Animation Time'),
                    subtitle: _('Duration of the dropdown animation in milliseconds'),
                    field: 'animationTime',
                    lower: 0,
                    upper: 500,
                    step: 5,
                })
            );
            group.add(
                this._createSwitchRow({
                    title: _('Auto Hide'),
                    subtitle: _('Hide the window when it loses focus'),
                    field: 'autoHide',
                })
            );
            group.add(
                this._createSwitchRow({
                    title: _('Always On Top'),
                    subtitle: _('Show above other non-topmost windows'),
                    field: 'alwaysOnTop',
                })
            );
            group.add(
                this._createSwitchRow({
                    title: _('Hide In Overview and Alt-Tab'),
                    subtitle: _('Do not show this window in overview mode or Alt+Tab'),
                    field: 'skipTaskbar',
                })
            );

            this._page.add(group);
            this._syncMonitorScreenSensitivity();
        }

        /**
         * Builds advanced profile rows.
         *
         * @returns {void}
         */
        _buildAdvancedGroup() {
            const group = new Adw.PreferencesGroup({
                title: _('Advanced'),
            });

            this._launchArgsRow = new Adw.EntryRow({
                title: _('Launch Options'),
                text: this._profile.launchArgs,
                show_apply_button: false,
            });
            group.add(this._launchArgsRow);
            this._page.add(group);
        }

        /**
         * Builds the save action row.
         *
         * @returns {void}
         */
        _buildSaveGroup() {
            const group = new Adw.PreferencesGroup();
            const saveButton = new Gtk.Button({
                label: _('Save Profile'),
                valign: Gtk.Align.CENTER,
            });
            const saveRow = new Adw.ActionRow({
                title: _('Save Profile'),
                subtitle: _('Validate and store this profile'),
                activatable: true,
            });

            saveButton.add_css_class('suggested-action');
            saveButton.connect('clicked', () => this._saveProfile());
            saveRow.add_suffix(saveButton);
            saveRow.set_activatable_widget(saveButton);
            group.add(saveRow);
            this._page.add(group);
        }

        /**
         * Opens the app chooser and updates the profile app id.
         *
         * @returns {void}
         */
        _openAppChooser() {
            const dialog = new AppChooserDialog(getSelectableApps(), this);

            dialog.connect('app-selected', (_source, appId) => {
                this._profile.appId = appId;
                this._appRow.set_subtitle(appId);
                setAppIconImage(this._appIcon, getDesktopAppInfo(appId));
            });

            dialog.present();
        }

        /**
         * Creates an integer spin row bound to a profile window field.
         *
         * @param {object} params - Row parameters.
         * @param {string} params.title - Row title.
         * @param {string} params.subtitle - Row subtitle.
         * @param {string} params.field - Window field to update.
         * @param {number} params.lower - Minimum value.
         * @param {number} params.upper - Maximum value.
         * @param {number} params.step - Step increment.
         * @returns {Adw.SpinRow} Configured spin row.
         */
        _createSpinRow({ title, subtitle, field, lower, upper, step }) {
            const row = new Adw.SpinRow({
                title,
                subtitle,
                adjustment: new Gtk.Adjustment({
                    lower,
                    step_increment: step,
                    upper,
                    value: this._profile.window[field],
                }),
            });

            row.connect('changed', () => {
                this._updateWindow({ [field]: Math.round(row.get_value()) });
            });

            return row;
        }

        /**
         * Creates a switch row bound to a profile window field.
         *
         * @param {object} params - Row parameters.
         * @param {string} params.title - Row title.
         * @param {string} params.subtitle - Row subtitle.
         * @param {string} params.field - Window field to update.
         * @returns {Adw.SwitchRow} Configured switch row.
         */
        _createSwitchRow({ title, subtitle, field }) {
            const row = new Adw.SwitchRow({
                title,
                subtitle,
                active: this._profile.window[field],
            });

            row.connect('notify::active', () => {
                this._updateWindow({ [field]: row.active });
            });

            return row;
        }

        /**
         * Creates the horizontal alignment choice row.
         *
         * @returns {Adw.ComboRow} Configured combo row.
         */
        _createHorizontalAlignmentRow() {
            const model = createNumericChoiceModel(HORIZONTAL_ALIGNMENT_OPTIONS);
            const selected = HORIZONTAL_ALIGNMENT_OPTIONS.findIndex(
                option => option.value === this._profile.window.horizontalAlignment
            );
            const row = new Adw.ComboRow({
                title: _('Horizontal Alignment'),
                subtitle: _('Control the horizontal window position'),
                model,
                expression: Gtk.PropertyExpression.new(
                    GenericObjectModel.$gtype,
                    null,
                    'name'
                ),
                selected: Math.max(selected, 0),
            });

            row.connect('notify::selected', () => {
                this._updateWindow({
                    horizontalAlignment:
                        HORIZONTAL_ALIGNMENT_OPTIONS[row.selected].value,
                });
            });

            return row;
        }

        /**
         * Creates the monitor mode choice row.
         *
         * @returns {Adw.ComboRow} Configured combo row.
         */
        _createMonitorModeRow() {
            const model = createStringChoiceModel(MONITOR_MODE_OPTIONS);
            const selected = MONITOR_MODE_OPTIONS.findIndex(
                option => option.value === this._profile.window.monitorMode
            );
            const row = new Adw.ComboRow({
                title: _('Monitor Mode'),
                subtitle: _('Choose how this profile selects a display'),
                model,
                expression: Gtk.PropertyExpression.new(
                    GenericStringObjectModel.$gtype,
                    null,
                    'name'
                ),
                selected: Math.max(selected, 0),
            });

            row.connect('notify::selected', () => {
                const selectedMode = MONITOR_MODE_OPTIONS[row.selected].value;

                this._updateWindow({ monitorMode: selectedMode });
                this._syncMonitorScreenSensitivity();
            });

            return row;
        }

        /**
         * Creates the monitor screen choice row.
         *
         * @returns {Adw.ComboRow} Configured combo row.
         */
        _createMonitorScreenRow() {
            const model = new Gio.ListStore({
                item_type: GenericObjectModel.$gtype,
            });
            const monitors = getConnectedMonitorsList();

            if (monitors.length === 0) {
                model.append(new GenericObjectModel(_('Display 1'), 0));
            }

            for (const [index, monitor] of monitors.entries()) {
                model.append(
                    new GenericObjectModel(getMonitorDisplayName(monitor, index), index)
                );
            }

            const selectedMonitorScreen = clamp(
                this._profile.window.monitorScreen,
                0,
                model.get_n_items() - 1
            );

            this._updateWindow({ monitorScreen: selectedMonitorScreen });

            this._monitorScreenRow = new Adw.ComboRow({
                title: _('Display'),
                subtitle: _('Display used when monitor mode is Selected Display'),
                model,
                expression: Gtk.PropertyExpression.new(
                    GenericObjectModel.$gtype,
                    null,
                    'name'
                ),
                selected: selectedMonitorScreen,
            });

            this._monitorScreenRow.connect('notify::selected', () => {
                this._updateWindow({ monitorScreen: this._monitorScreenRow.selected });
            });

            return this._monitorScreenRow;
        }

        /**
         * Updates a subset of window fields in the editable profile.
         *
         * @param {object} updates - Partial window settings.
         * @returns {void}
         */
        _updateWindow(updates) {
            this._profile.window = {
                ...this._profile.window,
                ...updates,
            };
        }

        /**
         * Enables monitor screen selection only for selected-display mode.
         *
         * @returns {void}
         */
        _syncMonitorScreenSensitivity() {
            if (!this._monitorScreenRow) {
                return;
            }

            this._monitorScreenRow.set_sensitive(
                this._profile.window.monitorMode === 'selected'
            );
        }

        /**
         * Validates and emits the edited profile.
         *
         * @returns {void}
         */
        _saveProfile() {
            this._profile.launchArgs = this._launchArgsRow.text;

            const nextProfiles = this._buildNextProfiles(this._profile);
            const validation = validateProfilePreferences(nextProfiles, {
                isShortcutAcceleratorValid: isShortcutAcceleratorStringValid,
            });

            if (!validation.valid) {
                this._showValidationError(validation.errors);
                return;
            }

            this.emit('profile-saved', JSON.stringify(this._profile));
            this.close();
        }

        /**
         * Builds the next full profile list with the edited profile merged in.
         *
         * @param {object} savedProfile - Edited profile.
         * @returns {object[]} Full profile list candidate.
         */
        _buildNextProfiles(savedProfile) {
            let replaced = false;
            const nextProfiles = this._existingProfiles.map(existingProfile => {
                if (existingProfile.id !== savedProfile.id) {
                    return existingProfile;
                }

                replaced = true;
                return savedProfile;
            });

            if (!replaced) {
                nextProfiles.push(savedProfile);
            }

            return nextProfiles;
        }

        /**
         * Shows a validation error dialog.
         *
         * @param {object[]} errors - Validation diagnostics.
         * @returns {void}
         */
        _showValidationError(errors) {
            const dialog = Adw.MessageDialog.new(
                this,
                _('Invalid Profile'),
                getProfileValidationErrorBody(errors)
            );

            dialog.add_response('close', _('Close'));
            dialog.set_default_response('close');
            dialog.set_close_response('close');
            dialog.connect('response', () => dialog.destroy());
            dialog.present();
        }
    }
);

/**
 * Creates a Gio list model for numeric choices.
 *
 * @param {{ label: string, value: number }[]} options - Choice options.
 * @returns {Gio.ListStore} List model for ComboRow.
 */
function createNumericChoiceModel(options) {
    const model = new Gio.ListStore({
        item_type: GenericObjectModel.$gtype,
    });

    options.forEach(option => {
        model.append(new GenericObjectModel(option.label, option.value));
    });

    return model;
}

/**
 * Creates a Gio list model for string choices.
 *
 * @param {{ label: string, value: string }[]} options - Choice options.
 * @returns {Gio.ListStore} List model for ComboRow.
 */
function createStringChoiceModel(options) {
    const model = new Gio.ListStore({
        item_type: GenericStringObjectModel.$gtype,
    });

    options.forEach(option => {
        model.append(new GenericStringObjectModel(option.label, option.value));
    });

    return model;
}

/**
 * Returns all connected monitors available to preferences.
 *
 * @returns {Gdk.Monitor[]} Connected monitors.
 */
function getConnectedMonitorsList() {
    const monitors = [];
    const display = Gdk.Display.get_default();

    if (!display || !('get_monitors' in display)) {
        console.warn(`Could not get monitor list from Display of type ${display}`);
        return monitors;
    }

    const monitorsAvailable = display.get_monitors();

    for (let index = 0; index < monitorsAvailable.get_n_items(); index++) {
        monitors.push(monitorsAvailable.get_item(index));
    }

    return monitors;
}

/**
 * Returns a user-facing monitor label.
 *
 * @param {Gdk.Monitor} monitor - Monitor object.
 * @param {number} index - Monitor index.
 * @returns {string} Monitor label.
 */
function getMonitorDisplayName(monitor, index) {
    return `${monitor.description || _('Display')} ${index + 1}`.toUpperCase();
}

/**
 * Returns the best display name for an app.
 *
 * @param {Gio.AppInfo} app - Application info.
 * @returns {string} Display name.
 */
function getAppDisplayName(app) {
    return app.get_display_name() || app.get_name() || app.get_id() || _('Unknown Application');
}

/**
 * Loads desktop app info by app id.
 *
 * @param {string} appId - Desktop application id.
 * @returns {Gio.AppInfo | null} Desktop application info.
 */
function getDesktopAppInfo(appId) {
    if (!appId) {
        return null;
    }

    return GioUnix.DesktopAppInfo.new(appId);
}

/**
 * Updates an existing image with an app icon.
 *
 * @param {Gtk.Image} image - Image widget to update.
 * @param {Gio.AppInfo | null} app - Application info to render.
 * @returns {void}
 */
function setAppIconImage(image, app) {
    const appIconString = app?.get_icon()?.to_string() ?? 'icon-missing';

    image.clear();
    image.set_from_gicon(Gio.icon_new_for_string(appIconString));
}

/**
 * Deep clones a profile list for isolated editing.
 *
 * @param {object[]} profiles - Profiles to clone.
 * @returns {object[]} Cloned profile list.
 */
function cloneProfiles(profiles) {
    return profiles.map(profile => cloneProfile(profile));
}

/**
 * Deep clones one profile for isolated editing.
 *
 * @param {object} profile - Profile to clone.
 * @returns {object} Cloned profile.
 */
function cloneProfile(profile) {
    return JSON.parse(JSON.stringify(profile));
}

/**
 * Clamps a number to an inclusive range.
 *
 * @param {number} value - Candidate value.
 * @param {number} lower - Minimum value.
 * @param {number} upper - Maximum value.
 * @returns {number} Clamped value.
 */
function clamp(value, lower, upper) {
    return Math.max(lower, Math.min(value, upper));
}
