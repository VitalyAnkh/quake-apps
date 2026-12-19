# GNOME Shell Extension - Quake Apps

![License: GPL v3](https://img.shields.io/badge/License-GPL%20v3-blue.svg)

<p align="center">
  <img src="assets/icon.png" width="200" alt="Quake Apps extension icon" />
</p>

<p align="center"><em>Quake Apps: Quake-style drop-down windows for GNOME Shell app profiles, inspired by classic Quake games.</em></p>

## Demo

See `assets/demo.mp4` for the current demo recording.

> [!TIP]
> The demo uses Alacritty with window decorations disabled for a seamless drop-down look, but Quake Apps can target arbitrary desktop applications.

## Settings

![Settings](assets/screenshot-settings.png)

## Overview

Supports GNOME Shell 45 through 51. With empty launch arguments, the shortcut
shows an existing normal window, including a minimized one. If several are
available, it uses GNOME's window order (current workspace, visibility, then
recent use). If the app is stopped, it activates the desktop launcher. Later
presses toggle just the selected window. For a separate window, configure
the application's new-window argument; custom launches leave existing
windows alone.

Use Ctrl, Alt, Super or another non-Shift modifier for typing keys. Function
keys, the traditional grave key and common media keys can be used alone.
Assign each global shortcut
to only one handler. For Warp, disable its own
**Global Hotkey > Show/hide all windows** if Quake Apps owns the same key.
Warp can withdraw its windows from the desktop while keeping the terminal
sessions alive. If a previously managed client is still running with no
desktop window, Quake Apps asks you to show its windows instead of starting
an empty one. The protection survives re-enabling the extension during the
same desktop session. If the app actually closed its last window but kept
running, choose **Launch Anyway** in the notification to allow a single
launch. Quake Apps checks again for a usable window before launching.

The GNOME Shell Extension - Quake Apps provides Quake-style drop-down windows for desktop applications. Configure one or more app profiles, assign each profile a shortcut, and tune each profile's size, position, launch arguments, and window behavior independently.

Key features include:

- **Profile Hotkeys:** Assign different shortcuts to different desktop applications.
- **Per-App Window Behavior:** Configure size, monitor placement, animation timing, auto-hide, always-on-top, and taskbar visibility per profile.
- **Advanced Launch Options:** Append profile-specific command-line arguments when launching an application.
- **Multi-Display Support:** Choose where each app profile appears on multi-monitor setups.

---

## Installation

### Via GNOME Extensions Website

Quake Apps uses the new extension UUID `quake-apps@vitalyankh.github.io`. Publish it as a separate extension on the GNOME Extensions website instead of upgrading the old extension identity.

### Manual Installation

If you prefer manual installation, follow these steps:

1. Clone this repository to your system:

```bash
git clone https://github.com/VitalyAnkh/quake-apps.git
```

2. Run the provided installation script:

```bash
make install
```

## Contributing

### Setup

1. Fork this repo on GitHub
2. Clone your new repo
3. From the project root, install the development dependencies using Node.js 26.13 or newer:

```bash
npm ci
```

```bash
make install
```

4. Make your changes, run the unit tests and build a test package:

```bash
npm run check
make pack
```

### Isolated Shell tests

On GNOME Shell 51, test the built archive without installing it or restarting
the current desktop. The runner requires Bash, GJS with GTK 4 and GLibUnix,
Xwayland, D-Bus, GLib tools, GNU timeout and unzip. It uses a temporary HOME,
private settings and session bus, a virtual monitor and disposable GTK clients.

```bash
bash scripts/shell-smoke/run.sh
QUAKE_TEST_ROUNDS=20 bash scripts/shell-smoke/run.sh
```

Both Wayland and X11 are tested by default. Use `QUAKE_TEST_BACKENDS=wayland`
for a Wayland-only run. The tests exercise the real Shell actor lifecycle,
rapid toggles, interrupted close, session protection and shortcut writes.
The test driver is not part of the release. Do not install it in a live session.

To test preferences separately, use an isolated X server with the Shell
Extensions resources and typelibs available. Pass the resource directory and
an unpacked extension directory ending in `gnome-shell/extensions/<UUID>`
with compiled schemas to `scripts/smoke-spin-save.js`:

```bash
LC_ALL=C.UTF-8 GSETTINGS_BACKEND=memory GDK_BACKEND=x11 xvfb-run -a \
  dbus-run-session -- gjs -m scripts/smoke-spin-save.js "$resources" "$extension_dir"
```

### Release Process

This project uses [semantic-release](https://semantic-release.gitbook.io/) for automated versioning and releases. The release process is triggered automatically when commits are pushed to the `main` branch.

#### Commit Message Format

Use [conventional commits](https://www.conventionalcommits.org/) format for release-driving commits:

- `feat:` - A new feature (triggers a minor release)
- `fix:` - A bug fix (triggers a patch release)
- `docs:` - Documentation changes
- `style:` - Code style changes (formatting, etc.)
- `refactor:` - Code refactoring
- `test:` - Adding or updating tests
- `chore:` - Build process or auxiliary tool changes

Example:

```text
feat: add profile import support
fix: keep shortcut slots clear after failed registration
docs: update installation instructions
```

#### What Happens on Release

When you push to `main` with proper conventional commit messages:

1. **Version Calculation**: semantic-release analyzes commit messages and determines the next version
2. **Version Updates**: Updates both `package.json` and `src/metadata.json` with the new version
3. **Changelog**: Generates/updates `CHANGELOG.md` with release notes
4. **Git Tag**: Creates a git tag for the release
5. **GitHub Release**: Creates a GitHub release with generated notes

Both `package.json` version and `metadata.json` `version-name` will be updated to match, while `metadata.json` `version` (GNOME extension version) will be incremented automatically.

### Debugging

- Watch extension logs

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```

- Watch preferences window logs

```bash
journalctl -f -o cat /usr/bin/gjs
```

- Watch GSettings updates:

```bash
dconf watch /org/gnome/shell/extensions/quake-apps/
```

## GJS docs

GNOME Shell Extensions documentation and tutorial: https://gjs.guide/extensions/

---

Maintained as Quake Apps by [VitalyAnkh](https://github.com/VitalyAnkh).
