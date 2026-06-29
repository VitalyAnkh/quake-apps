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

  it("retries failed destroy actions while the quake mode handle still exists", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "destroy", profileId: "p_cleanup" };
    const quakeModesByProfileId = new Map([["p_cleanup", {}]]);

    pendingActions.recordFailure(action, [], quakeModesByProfileId);

    assert.deepEqual(
      pendingActions.merge([], [], quakeModesByProfileId),
      [action]
    );
  });

  it("drops pending destroy actions after the quake mode handle is gone", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "destroy", profileId: "p_cleanup" };
    const quakeModesByProfileId = new Map([["p_cleanup", {}]]);

    pendingActions.recordFailure(action, [], quakeModesByProfileId);

    assert.deepEqual(pendingActions.merge([], [], new Map()), []);
  });

  it("does not track destroy failures when no quake mode handle exists", () => {
    const pendingActions = new PendingProfileActions();
    const action = { type: "destroy", profileId: "p_missing" };

    pendingActions.recordFailure(action, [], new Map());

    assert.deepEqual(pendingActions.merge([], [], new Map()), []);
  });
});
