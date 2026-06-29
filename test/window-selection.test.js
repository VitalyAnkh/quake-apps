/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { selectNewWindow } from "../src/window-selection.js";

describe("window selection", () => {
  it("selects the first current window that was not present before launch", () => {
    const existingFirst = { id: "existing-first" };
    const existingSecond = { id: "existing-second" };
    const launched = { id: "launched" };

    assert.equal(
      selectNewWindow(
        [existingFirst, existingSecond],
        [existingFirst, launched, existingSecond]
      ),
      launched
    );
  });

  it("keeps waiting when no current window is new", () => {
    const existing = { id: "existing" };

    assert.equal(selectNewWindow([existing], [existing]), null);
  });
});
