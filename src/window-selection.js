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

/**
 * Selects the first window that was not present before launch started.
 *
 * @param {object[]} previousWindows - Windows present before spawning.
 * @param {object[]} currentWindows - Windows currently owned by the app.
 * @returns {object | null} Newly appeared window, or null if none exists yet.
 */
export function selectNewWindow(previousWindows, currentWindows) {
  const previousWindowSet = new Set(previousWindows);

  return (
    currentWindows.find((window) => !previousWindowSet.has(window)) ?? null
  );
}
