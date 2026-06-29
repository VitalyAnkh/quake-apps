/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PendingProfileActions } from "../src/pending-profile-actions.js";

function profile(id) {
  return { id };
}

describe("pending profile actions", () => {
  it("retries failed apply-window-update actions on a later reload", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "apply-window-update", profileId: "p_retry" };
    const profiles = [profile("p_retry")];

    pendingActions.recordFailure(action, profiles);

    assert.deepEqual(pendingActions.merge([], profiles), [action]);
  });

  it("clears a pending apply-window-update after it applies successfully", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "apply-window-update", profileId: "p_retry" };
    const profiles = [profile("p_retry")];

    pendingActions.recordFailure(action, profiles);
    pendingActions.recordSuccess(action);

    assert.deepEqual(pendingActions.merge([], profiles), []);
  });

  it("drops pending actions when the profile is no longer runtime-valid", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "apply-window-update", profileId: "p_removed" };

    pendingActions.recordFailure(action, [profile("p_removed")]);

    assert.deepEqual(pendingActions.merge([], []), []);
  });

  it("does not track binding actions in the non-binding retry queue", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "register", profileId: "p_binding" };
    const profiles = [profile("p_binding")];

    pendingActions.recordFailure(action, profiles);

    assert.deepEqual(pendingActions.merge([], profiles), []);
  });

  it("does not duplicate a pending action already produced by diff", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "apply-window-update", profileId: "p_retry" };
    const profiles = [profile("p_retry")];

    pendingActions.recordFailure(action, profiles);

    assert.deepEqual(pendingActions.merge([action], profiles), [action]);
  });
});
