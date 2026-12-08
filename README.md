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

Supports GNOME Shell 45 through 51. The first shortcut press opens a new window
for the profile and shows it; later presses toggle that window. Leave launch
arguments empty to use the application's desktop launcher. Applications that
reuse an existing window must support opening a separate window to be used
alongside an ordinary window of the same app.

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

4. Make your changes to the code
5. Start a nested GNOME Shell session to test your changes

```bash
dbus-run-session -- gnome-shell --nested --wayland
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
