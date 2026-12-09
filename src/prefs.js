/*
 * Quake Apps for GNOME Shell 45+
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

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import {
  ExtensionPreferences,
  gettext as _,
} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";
import { serializeProfiles } from "./profile-store.js";
import {
  buildProfileDeleteCandidateByIndex,
  buildProfileEnableToggleCandidate,
  buildProfileSaveCandidate,
  isProfileEnabledActive,
  loadProfilesForPreferences,
  validateProfileSaveCandidate,
} from "./prefs-profile-validation.js";
import {
  ProfileEditorDialog,
  getAppIconImage,
  getProfileValidationErrorBody,
  isShortcutAcceleratorStringValid,
} from "./prefs-profile-dialog.js";

/** Preferences entrypoint for the Quake Apps extension. */
export default class QuakeAppsPreferences extends ExtensionPreferences {
  /**
   * Fills the preferences window with profile-first settings UI.
   *
   * @param {Adw.PreferencesWindow} window - Preferences window to populate.
   * @returns {Promise<void>} Promise resolved after the UI is built.
   */
  fillPreferencesWindow(window) {
    const settings = this.getSettings();
    const page = new Adw.PreferencesPage({
      title: _("Quake Profiles"),
      name: "quake-profile-preferences",
    });
    const profilesGroup = new Adw.PreferencesGroup({
      title: _("Profiles"),
    });
    let profileRows = [];

    page.add(profilesGroup);

    const refresh = () => {
      profileRows.forEach((row) => profilesGroup.remove(row));
      profileRows = [];

      const loadResult = loadProfilesForPreferences(
        settings.get_string("profiles"),
        {
          warn: (message) => console.warn(message),
        }
      );

      if (!loadResult.validRaw) {
        this._addProfileGroupRow(
          profilesGroup,
          profileRows,
          this._createDamagedProfilesRow(loadResult.loadErrors)
        );
        return;
      }

      const profiles = loadResult.profiles;

      if (profiles.length === 0) {
        this._addProfileGroupRow(
          profilesGroup,
          profileRows,
          this._createEmptyProfilesRow()
        );
      }

      profiles.forEach((profile, profileIndex) => {
        this._addProfileGroupRow(
          profilesGroup,
          profileRows,
          this._createProfileRow(
            window,
            settings,
            profiles,
            profile,
            profileIndex
          )
        );
      });

      this._addProfileGroupRow(
        profilesGroup,
        profileRows,
        this._createAddProfileRow(window, settings)
      );
    };

    settings.connect("changed::profiles", refresh);
    refresh();
    window.add(page);

    return Promise.resolve();
  }

  /**
   * Creates one row for an existing profile.
   *
   * @param {Adw.PreferencesWindow} window - Parent preferences window.
   * @param {Gio.Settings} settings - Extension settings.
   * @param {object[]} profiles - Current profile list.
   * @param {object} profile - Profile represented by this row.
   * @param {number} profileIndex - Zero-based profile row index.
   * @returns {Adw.ActionRow} Profile row.
   */
  _createProfileRow(window, settings, profiles, profile, profileIndex) {
    const app = this._findApp(profile.appId);
    const title = app ? app.get_display_name() : _("Application not found");
    const row = new Adw.ActionRow({
      title,
      subtitle: `${profile.shortcut || _("No shortcut")} · ${profile.window.verticalSize}% × ${profile.window.horizontalSize}%`,
      activatable: true,
    });
    const enableSwitch = new Gtk.Switch({
      active: isProfileEnabledActive(profile),
      valign: Gtk.Align.CENTER,
    });
    const deleteButton = Gtk.Button.new_from_icon_name("user-trash-symbolic");

    deleteButton.set_valign(Gtk.Align.CENTER);
    deleteButton.add_css_class("flat");
    deleteButton.add_css_class("destructive-action");

    row.add_prefix(getAppIconImage(app));
    row.add_suffix(enableSwitch);
    row.add_suffix(deleteButton);

    let resettingEnableSwitch = false;

    enableSwitch.connect("notify::active", () => {
      if (resettingEnableSwitch) {
        return;
      }

      const toggleResult = buildProfileEnableToggleCandidate(
        profiles,
        profile.id,
        enableSwitch.active,
        {
          isShortcutAcceleratorValid: isShortcutAcceleratorStringValid,
        }
      );

      if (!toggleResult.valid) {
        this._showValidationError(window, toggleResult.errors);
        resettingEnableSwitch = true;
        enableSwitch.active = isProfileEnabledActive(profile);
        resettingEnableSwitch = false;
        return;
      }

      this._saveProfiles(window, settings, toggleResult.profiles);
    });

    deleteButton.connect("clicked", () => {
      const deleteResult = buildProfileDeleteCandidateByIndex(
        profiles,
        profileIndex,
        {
          isShortcutAcceleratorValid: isShortcutAcceleratorStringValid,
        }
      );

      if (!deleteResult.valid) {
        this._showValidationError(window, deleteResult.errors);
        return;
      }

      this._saveProfiles(window, settings, deleteResult.profiles);
    });

    row.connect("activated", () => {
      this._openProfileEditor(window, settings, profile, profileIndex);
    });

    return row;
  }

  /**
   * Opens the profile editor and persists its saved result.
   *
   * @param {Adw.PreferencesWindow} window - Parent preferences window.
   * @param {Gio.Settings} settings - Extension settings.
   * @param {object | null} profile - Existing profile or null for a new one.
   * @param {number | null} [profileIndex] - Original profile row index.
   * @returns {void}
   */
  _openProfileEditor(window, settings, profile, profileIndex = null) {
    const dialog = new ProfileEditorDialog({
      parent: window,
      profile,
    });

    dialog.connect("save-requested", (_source, savedProfileJson) => {
      const savedProfile = JSON.parse(savedProfileJson);
      const loadResult = loadProfilesForPreferences(
        settings.get_string("profiles"),
        {
          warn: (message) => console.warn(message),
        }
      );

      if (!loadResult.validRaw) {
        this._showValidationError(dialog, loadResult.loadErrors);
        return;
      }

      const saveResult = buildProfileSaveCandidate(
        loadResult.profiles,
        savedProfile,
        {
          isNew: profile === null,
          originalIndex: profileIndex,
          originalId: profile?.id ?? null,
          originalProfile: profile,
          validationOptions: {
            isShortcutAcceleratorValid: isShortcutAcceleratorStringValid,
          },
        }
      );

      if (!saveResult.valid) {
        this._showValidationError(dialog, saveResult.errors);
        return;
      }

      if (this._writeProfiles(dialog, settings, saveResult.profiles)) dialog.close();
    });

    dialog.present();
  }

  /**
   * Shows a validation error dialog.
   *
   * @param {Adw.PreferencesWindow} window - Parent preferences window.
   * @param {object[]} errors - Validation diagnostics.
   * @returns {void}
   */
  _showValidationError(window, errors) {
    const dialog = Adw.MessageDialog.new(
      window,
      _("Invalid Profile"),
      getProfileValidationErrorBody(errors)
    );

    dialog.add_response("close", _("Close"));
    dialog.set_default_response("close");
    dialog.set_close_response("close");
    dialog.connect("response", () => dialog.destroy());
    dialog.present();
  }

  /**
   * Validates and persists profiles to GSettings through the profile store serializer.
   *
   * @param {Adw.PreferencesWindow} window - Parent preferences window.
   * @param {Gio.Settings} settings - Extension settings.
   * @param {object[]} profiles - Profiles to save.
   * @returns {boolean} Whether the candidate was written.
   */
  _saveProfiles(window, settings, profiles) {
    const loadResult = loadProfilesForPreferences(
      settings.get_string("profiles"),
      {
        warn: (message) => console.warn(message),
      }
    );

    if (!loadResult.validRaw) {
      this._showValidationError(window, loadResult.loadErrors);
      return false;
    }

    const saveResult = validateProfileSaveCandidate(profiles, {
      isShortcutAcceleratorValid: isShortcutAcceleratorStringValid,
    });

    if (!saveResult.shouldWrite) {
      this._showValidationError(window, saveResult.errors);
      return false;
    }

    return this._writeProfiles(window, settings, saveResult.profiles);
  }

  /**
   * Writes an already validated list, leaving the draft open on write failure.
   *
   * @param {Adw.PreferencesWindow} window - Parent for error messages.
   * @param {Gio.Settings} settings - Extension settings.
   * @param {object[]} profiles - Validated list.
   * @returns {boolean} Whether GSettings accepted the write.
   */
  _writeProfiles(window, settings, profiles) {
    if (settings.set_string("profiles", serializeProfiles(profiles))) return true;
    window.add_toast(new Adw.Toast({ title: _("Could not write profile settings.") }));
    return false;
  }

  /**
   * Creates the empty-state row.
   *
   * @returns {Adw.ActionRow} Empty-state row.
   */
  _createEmptyProfilesRow() {
    return new Adw.ActionRow({
      title: _("No profiles configured"),
      subtitle: _("Add a profile to bind an application and shortcut."),
      sensitive: false,
    });
  }

  /**
   * Creates an inert damaged-state row for raw profile storage load failures.
   *
   * @param {object[]} loadErrors - Raw load diagnostics.
   * @returns {Adw.ActionRow} Damaged-state row.
   */
  _createDamagedProfilesRow(loadErrors) {
    return new Adw.ActionRow({
      title: _("Profiles data could not be loaded"),
      subtitle: getProfileValidationErrorBody(loadErrors),
      sensitive: false,
    });
  }

  /**
   * Creates the add-profile row.
   *
   * @param {Adw.PreferencesWindow} window - Parent preferences window.
   * @param {Gio.Settings} settings - Extension settings.
   * @returns {Adw.ActionRow} Add-profile row.
   */
  _createAddProfileRow(window, settings) {
    const row = new Adw.ActionRow({
      title: _("Add Profile"),
      subtitle: _("Create a new application shortcut profile"),
      activatable: true,
    });
    const addImage = new Gtk.Image({
      icon_name: "list-add-symbolic",
      iconSize: Gtk.IconSize.LARGE,
    });

    row.add_prefix(addImage);
    row.connect("activated", () => {
      this._openProfileEditor(window, settings, null);
    });

    return row;
  }

  /**
   * Tracks a row so the group can be rebuilt safely.
   *
   * @param {Adw.PreferencesGroup} group - Profiles group.
   * @param {Adw.ActionRow[]} rows - Mutable row list.
   * @param {Adw.ActionRow} row - Row to add.
   * @returns {void}
   */
  _addProfileGroupRow(group, rows, row) {
    group.add(row);
    rows.push(row);
  }

  /**
   * Finds a visible app by desktop application id.
   *
   * @param {string} appId - Desktop application id.
   * @returns {Gio.AppInfo | null} Matching app info.
   */
  _findApp(appId) {
    if (!appId) {
      return null;
    }

    return Gio.app_info_get_all().find((app) => app.get_id() === appId) ?? null;
  }
}
