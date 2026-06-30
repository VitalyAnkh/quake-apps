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

/**
 * Checks whether a hotkey callback still has a live extension runtime.
 *
 * @param {object} runtime - Extension instance or compatible runtime object.
 * @param {symbol | null | undefined} callbackGeneration - Runtime generation captured by the callback.
 * @param {{ profileId: string, bindingName: string, token: symbol } | null} [bindingIdentity] - Binding identity captured by the callback.
 * @returns {boolean} Whether profile hotkey handling may proceed.
 */
export function isHotkeyRuntimeReady(
  runtime,
  callbackGeneration,
  bindingIdentity = null
) {
  const runtimeReady = Boolean(
    runtime._isEnabled &&
      !runtime._isDisposed &&
      runtime._runtimeGeneration &&
      runtime._runtimeGeneration === callbackGeneration &&
      runtime._profilesById &&
      runtime._quakeModesByProfileId &&
      runtime._appSystem &&
      runtime._patchCoordinator
  );

  if (!runtimeReady) {
    return false;
  }

  if (!bindingIdentity) {
    return true;
  }

  return Boolean(
    runtime._bindingController?.isBindingActive(
      bindingIdentity.profileId,
      bindingIdentity.bindingName,
      bindingIdentity.token
    )
  );
}
