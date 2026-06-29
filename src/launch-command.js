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

const DESKTOP_FIELD_CODE_PATTERN = /%[fFuUdDnNickv]/g;
const PERCENT_LITERAL_SENTINEL = "\u0000QUAKE_TERMINAL_PERCENT\u0000";

/**
 * Cleans a desktop file Exec field for quake terminal launching.
 *
 * Desktop Exec field codes that require runtime file, URL, icon, name,
 * desktop-file, or deprecated device inputs are removed. Literal percent
 * escapes are preserved as percent signs.
 *
 * @param {unknown} exec - Raw Exec field value from a desktop file.
 * @returns {string} Cleaned command with field codes removed and whitespace normalized.
 */
export function cleanDesktopFileExec(exec) {
  if (typeof exec !== "string" || exec.length === 0) {
    return "";
  }

  return exec
    .replace(/%%/g, PERCENT_LITERAL_SENTINEL)
    .replace(DESKTOP_FIELD_CODE_PATTERN, "")
    .split(PERCENT_LITERAL_SENTINEL)
    .join("%")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds the command string used to launch a terminal profile.
 *
 * @param {unknown} exec - Raw desktop file Exec field value.
 * @param {unknown} launchArgs - Optional per-profile launch arguments.
 * @returns {string} Cleaned launch command with trimmed launch arguments appended.
 */
export function buildLaunchCommand(exec, launchArgs) {
  const cleanedExec = cleanDesktopFileExec(exec);
  const trimmedLaunchArgs =
    typeof launchArgs === "string" ? launchArgs.trim() : "";

  if (!cleanedExec) {
    return trimmedLaunchArgs;
  }

  if (!trimmedLaunchArgs) {
    return cleanedExec;
  }

  return `${cleanedExec} ${trimmedLaunchArgs}`;
}
