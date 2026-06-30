# Multi-App Hotkeys Design

Date: 2026-06-29
Status: Approved design, pending implementation plan

## Summary

Quake Apps currently supports one selected terminal application and one global shortcut. The approved redesign changes the extension into a profile-driven Quake-style app launcher: users can configure multiple desktop applications, give each app its own shortcut, and define independent window behavior per app profile.

The implementation will use one serialized `profiles` settings collection, one runtime keybinding per enabled profile, and one live `QuakeMode` instance per active profile. Version 1 supports arbitrary visible desktop applications, but does not allow multiple profiles for the same application. The data model still uses stable profile IDs so a future version can support multiple profiles for the same app without replacing the storage model.

## Goals

- Support arbitrary desktop applications, not only terminal-category apps.
- Allow each configured app to have its own hotkey.
- Allow each profile to have independent window behavior settings.
- Keep `Launch Options` as an advanced per-profile field for all apps.
- Use stable profile IDs so runtime state and future same-app multi-profile support are possible.
- Do not auto-migrate existing single-app settings; new profile list starts empty.
- Add a real test framework based on Node's built-in `node:test` runner.

## Non-goals for Version 1

- No automatic migration from the old single-app settings or old global window settings.
- No multiple profiles for the same `appId` in the preferences UI.
- No drag-and-drop profile ordering.
- No reliable external system-wide shortcut conflict preflight.
- No full GNOME Shell end-to-end automation test harness in the first implementation slice.

## Current State and Constraints

Current repository evidence:

- `src/schemas/org.gnome.shell.extensions.quake-apps.gschema.xml` now defines `profiles` plus per-profile shortcut slots; old single-app keys were removed for the new extension identity.
- `src/extension.js` registers exactly one keybinding and stores one `_quakeMode` instance.
- `src/prefs.js` exposes a single terminal app selector, a single shortcut editor, global General/Position settings, and a `launch-args-map` keyed by app id.
- `src/quake-mode.js` expects one app instance, uses a fixed actor name `quake-apps`, reads global settings, and monkey-patches `Main.wm._shouldAnimateActor` per instance.
- The existing `launch-args-map` proves the project already accepts GSettings dictionary-style per-app data, but parallel maps are not suitable for the full profile model because profile fields must stay in sync.

GNOME/GJS constraints:

- `extension.js` and `prefs.js` run in different processes and must share state through GSettings.
- Preferences code can use GTK/Adwaita/GIO but cannot use Shell-only APIs such as `Shell`, `Meta`, `Clutter`, or `St`.
- GSettings can store complex values, but JSON string storage is simpler and easier to validate for a profile collection than a nested GVariant tuple array.

## Approved Approach

Use a single JSON-string GSettings key named `profiles`.

Each profile is a complete configuration record:

```json
[
  {
    "id": "p_1710000000000_abcd",
    "appId": "org.gnome.Nautilus.desktop",
    "shortcut": "<Super>n",
    "launchArgs": "",
    "enabled": true,
    "window": {
      "verticalSize": 50,
      "horizontalSize": 100,
      "horizontalAlignment": 2,
      "monitorMode": "primary",
      "monitorScreen": 0,
      "autoHide": true,
      "alwaysOnTop": false,
      "animationTime": 250,
      "skipTaskbar": true
    }
  }
]
```

The old schema keys may remain for compatibility and rollback safety, but the new runtime and preferences UI read and write only `profiles`.

## Data Model

### Profile fields

- `id`: stable generated profile id. It does not change when the app or shortcut changes.
- `appId`: desktop app id used with `Shell.AppSystem.lookup_app()` in runtime and `Gio.DesktopAppInfo` in preferences.
- `shortcut`: accelerator string captured by the preferences shortcut editor.
- `launchArgs`: advanced string appended to the cleaned desktop `Exec` command.
- `enabled`: whether the profile should register a keybinding.
- `window`: per-profile window behavior object.

### Window fields

- `verticalSize`
- `horizontalSize`
- `horizontalAlignment`
- `monitorMode`
- `monitorScreen`
- `autoHide`
- `alwaysOnTop`
- `animationTime`
- `skipTaskbar`

`monitorMode` should replace the current group of mutually exclusive booleans in the profile model. It can use values such as `selected`, `current`, `primary`, `leftmost`, `center`, and `rightmost`.

### Loading and normalization

Add pure helpers, for example in `src/profile-store.js`:

- `loadProfiles(rawJson)`
- `serializeProfiles(profiles)`
- `normalizeProfile(profile)`
- `createDefaultProfile(overrides)`

Rules:

- Invalid JSON returns an empty list and emits a warning through an injectable warning function.
- Missing optional fields are filled from defaults.
- Missing required fields produce invalid profile diagnostics rather than throwing.
- Unknown future fields are preserved where practical so future versions can evolve the schema.

### Validation

Add pure helpers, for example in `src/profile-validation.js`:

- `validateProfiles(profiles)`
- `validateProfile(profile, allProfiles)`

Version 1 validation rules:

- `appId` is required.
- `shortcut` is required.
- `id` is required and unique.
- `appId` must be unique across enabled/saved profiles.
- `shortcut` must be unique across enabled/saved profiles.
- Preferences must block saving invalid profiles.
- Runtime must defensively skip invalid profiles and continue with the rest.

## Runtime Design

`src/extension.js` becomes the profile orchestrator.

On `enable()`:

1. Read and normalize `profiles`.
2. Validate profiles.
3. Register one keybinding per enabled valid profile using an internal name such as `quake-profile-${profile.id}`.
4. Initialize:
   - `_profilesById`
   - `_quakeModesByProfileId`
   - `_registeredBindingNames`
   - one global shell patch coordinator
5. Connect to `changed::profiles`.

On hotkey activation:

1. Resolve the `profileId` from the binding handler.
2. Look up the profile in `_profilesById`.
3. Resolve `profile.appId` through `Shell.AppSystem.lookup_app()`.
4. If the app is missing, notify and return without affecting other profiles.
5. If no live `QuakeMode` exists for this profile, or the instance is dead, create one with the app, normalized profile config, and the global patch coordinator.
6. Call `toggle()` on that profile's `QuakeMode`.

On `changed::profiles`:

- Reload and validate profiles.
- Diff old and new profiles.
- Remove keybindings for deleted, disabled, or invalid profiles.
- Register keybindings for new valid profiles.
- Rebind when a shortcut changes.
- Destroy a live instance when app id or launch args change.
- Apply live window-setting updates when only window behavior changes.

A safe fallback is to unregister and destroy all profile instances before rebuilding, but the implementation should prefer a targeted diff because it has manageable complexity and avoids unnecessarily closing unrelated quake windows.

## QuakeMode Changes

`QuakeMode` should stop reading global `Gio.Settings` directly for profile-owned values. It should receive a normalized profile config or a profile config provider.

Required changes:

- Use `profile.id` as the instance identity.
- Use profile-specific actor names, for example `quake-apps-${profile.id}`, instead of the fixed `quake-apps` name.
- Read sizing, monitor, animation, auto-hide, always-on-top, and skip-taskbar from `profile.window`.
- Read launch args from `profile.launchArgs`.
- Expose a method such as `updateProfile(profile)` for live window behavior updates.
- Keep timeout/cancellable startup behavior isolated to the profile instance.
- Destroy only the affected profile instance on launch failure or window unmanaged events.

## Global Shell Patch Coordinator

Current `QuakeMode` instances individually patch and restore `Main.wm._shouldAnimateActor`. That is unsafe with multiple instances because each instance captures and restores global state independently.

Add one coordinator owned by the extension runtime:

- Installed once on `enable()`.
- Restored once on `disable()`.
- Tracks active quake actors or profile IDs.
- Applies the close animation only when the actor belongs to an active quake profile.
- Leaves all other shell windows on the original GNOME behavior.

## Preferences UI

Replace the single-app settings page with a profiles-first UI.

### Main page

- Add a `Profiles` group.
- Show one row per profile:
  - app icon
  - app display name
  - shortcut and short window summary in the subtitle
  - enable switch
  - edit button
  - delete button
- Show an empty state when no profiles exist.
- Add an `Add Profile` button.

### Add/Edit Profile dialog

Fields:

- Application selector
- Shortcut editor
- Window behavior settings
- Advanced `Launch Options`

The application selector should be app-generic:

- Require `app.get_id()`.
- Require `app.should_show()`.
- Do not require `terminal` category metadata.
- Sort by display name or app id.
- Use generic text such as “Select Application”.

Save behavior:

- Block missing app.
- Block missing shortcut.
- Block duplicate app in version 1.
- Block duplicate shortcut.
- When editing, allow the profile to keep its own existing app and shortcut.

### Removed old UI

The preferences UI should no longer show:

- single `Terminal Application`
- single `Toggle Shortcut`
- global General/Position settings as active controls

Old keys can stay in schema, but they should not be edited by the new UI.

## Error Handling

- Damaged `profiles` JSON: warn and use an empty profile list.
- Missing app: keep the profile, show “Application not found” in preferences, and skip or notify in runtime.
- Invalid shortcut: block in preferences; skip defensively in runtime.
- Duplicate app or shortcut: block in preferences; runtime registers only valid non-conflicting profiles and warns about skipped ones.
- External shortcut conflict: catch/best-effort handle `addKeybinding` failure, notify or warn, and continue registering other profiles.
- Launch failure: destroy only the affected profile instance.
- Disabled profile: remove its keybinding and destroy its live instance.
- Deleted profile: remove its keybinding and destroy its live instance.
- App or launch args changed: destroy old live instance so the next hotkey starts from the new launch configuration.
- Window behavior changed: apply live size/monitor/always-on-top/taskbar updates to the running instance where possible.

## Test Framework

Add a no-new-dependency test framework using Node's built-in `node:test` runner.

Package scripts:

```json
{
  "scripts": {
    "test": "node --test",
    "check": "npm test && npx eslint . && make compile"
  }
}
```

Pure modules should be extracted so tests do not import `gi://` or Shell resources:

- `src/profile-store.js`
- `src/profile-validation.js`
- `src/profile-diff.js`
- optional `src/launch-command.js`

Initial tests:

- `test/profile-store.test.js`
  - invalid JSON becomes empty profile list with diagnostics
  - missing optional fields are defaulted
  - stable IDs are preserved
  - serialization round-trips normalized profiles
- `test/profile-validation.test.js`
  - missing app fails
  - missing shortcut fails
  - duplicate app fails in version 1
  - duplicate shortcut fails
  - duplicate id fails
- `test/profile-diff.test.js`
  - new profile produces register action
  - deleted profile produces unregister/destroy action
  - shortcut change produces rebind action
  - app or launch args change produces destroy/recreate-on-next-toggle action
  - window-only change produces apply-window-update action
- `test/launch-command.test.js`
  - desktop Exec field code cleanup remains compatible
  - profile launch args are appended after cleanup

Implementation verification must include:

- `npm test`
- `npx eslint .`
- `make compile`
- `make pack`
- manual GNOME smoke testing

Manual smoke scenarios:

- Add two different app profiles with different shortcuts.
- Confirm each shortcut toggles the intended app.
- Confirm per-profile sizing/monitor/auto-hide/always-on-top behavior is independent.
- Disable and delete profiles and confirm keybindings are removed.
- Configure duplicate app/shortcut and confirm preferences rejects the save.
- Damage the `profiles` JSON and confirm preferences/runtime do not crash.
- Uninstall or remove a configured app and confirm only that profile is skipped.

## Documentation Updates

Update product copy away from terminal-only wording:

- README overview and feature list.
- Preferences labels and help dialog text.
- Schema summaries/descriptions for new `profiles` key.
- Translation source strings after UI text changes.

The extension name can remain “Quake Apps” for now, but user-facing feature descriptions should explain that profiles can target arbitrary desktop apps.

## Implementation Slices

Suggested order after implementation planning:

1. Add pure profile modules and Node test framework.
2. Add schema key and defaults.
3. Refactor launch-command pure logic out of `QuakeMode`.
4. Refactor `QuakeMode` to consume profile config and profile-specific actor identity.
5. Add global shell patch coordinator.
6. Rewrite `extension.js` orchestration for profile keybindings and live instances.
7. Rewrite preferences UI around profile list and Add/Edit dialog.
8. Update README/schema descriptions/translations.
9. Run automated checks and manual GNOME smoke.

## Open Implementation Notes

- Runtime should prefer targeted profile diffing. Full rebuild is acceptable only as a temporary fallback if targeted diffing proves unsafe.
- External shortcut conflict detection is best-effort because preferences cannot reliably inspect all GNOME/system bindings.
- Keeping old schema keys is for compatibility and rollback safety only; new runtime behavior must not depend on them.
