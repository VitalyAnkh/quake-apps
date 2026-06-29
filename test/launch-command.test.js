/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLaunchCommand,
  cleanDesktopFileExec,
} from "../src/launch-command.js";

describe("launch-command", () => {
  it("removes desktop Exec field codes while preserving literal percent signs", () => {
    assert.equal(
      cleanDesktopFileExec("kgx --new-window %U --title 100%% %i %c %k %v"),
      "kgx --new-window --title 100%"
    );
  });

  it("collapses and trims cleanup whitespace", () => {
    assert.equal(
      cleanDesktopFileExec("  kgx   %F\t\n  --wait   %u  "),
      "kgx --wait"
    );
  });

  it("appends launch args after the cleaned Exec command", () => {
    assert.equal(
      buildLaunchCommand("kgx --new-window %U", "--working-directory=/tmp"),
      "kgx --new-window --working-directory=/tmp"
    );
  });

  it("does not add trailing whitespace for empty launch args", () => {
    assert.equal(
      buildLaunchCommand("kgx --new-window %U", "   "),
      "kgx --new-window"
    );
  });

  it("returns an empty cleaned command for non-string Exec input", () => {
    assert.equal(cleanDesktopFileExec(null), "");
    assert.equal(cleanDesktopFileExec(undefined), "");
    assert.equal(cleanDesktopFileExec(42), "");
  });

  it("trims launch args before appending", () => {
    assert.equal(
      buildLaunchCommand("kgx", "   --title='Quake Terminal'   "),
      "kgx --title='Quake Terminal'"
    );
  });
});
