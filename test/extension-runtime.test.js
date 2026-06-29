/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

const EXTENSION_SOURCE_PATH = new URL("../src/extension.js", import.meta.url);

function readExtensionSource() {
  return fs.readFileSync(EXTENSION_SOURCE_PATH, "utf8");
}

function extractMethod(source, methodName) {
  const methodStart = source.indexOf(`  ${methodName}(`);
  assert.notEqual(methodStart, -1, `${methodName} not found`);

  const bodyStart = source.indexOf("{", methodStart);
  assert.notEqual(bodyStart, -1, `${methodName} body not found`);

  let depth = 0;

  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === "{") {
      depth += 1;
    }

    if (source[index] === "}") {
      depth -= 1;
    }

    if (depth === 0) {
      return source.slice(methodStart, index + 1);
    }
  }

  assert.fail(`${methodName} body did not close`);
}

describe("extension runtime source", () => {
  it("does not mark profile bindings registered when addKeybinding returns NONE", () => {
    const source = readExtensionSource();
    const registerProfile = extractMethod(source, "_registerProfile");
    const addKeybindingIndex = registerProfile.indexOf("Main.wm.addKeybinding(");
    const mapSetIndex = registerProfile.indexOf(
      "this._registeredBindingNames.set(profileId, bindingName);"
    );

    assert.match(
      registerProfile,
      /bindingAction\s*=\s*Main\.wm\.addKeybinding\(/,
      "addKeybinding return action must be captured"
    );
    assert.ok(addKeybindingIndex < mapSetIndex, "map write must follow addKeybinding");

    const beforeMapSet = registerProfile.slice(addKeybindingIndex, mapSetIndex);

    assert.match(
      beforeMapSet,
      /this\._isBindingActionFailure\(bindingAction\)/,
      "addKeybinding failure action must be checked before recording registration"
    );
    assert.match(
      beforeMapSet,
      /this\._settings\.set_strv\(bindingName, \[\]\);/,
      "failed addKeybinding action must clear the profile shortcut slot"
    );
  });

  it("treats both Meta NONE and zero keybinding actions as registration failures", () => {
    const source = readExtensionSource();
    const helper = extractMethod(source, "_isBindingActionFailure");

    assert.match(helper, /Meta\.KeyBindingAction\.NONE/);
    assert.match(helper, /bindingAction\s*===\s*0/);
  });
});
