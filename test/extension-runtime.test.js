/* eslint jsdoc/require-jsdoc: off */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ProfileBindingController } from "../src/profile-binding-controller.js";
import { MAX_PROFILE_COUNT } from "../src/profile-store.js";

function profile(overrides = {}) {
  return {
    id: "p_default",
    appId: "org.example.App.desktop",
    shortcut: "<Super>a",
    ...overrides,
  };
}

function createHarness(options = {}) {
  const strv = new Map();
  const setCalls = [];
  const setErrors =
    options.setErrors instanceof Map
      ? options.setErrors
      : new Map(options.setErrors ?? []);
  const removedBindings = [];
  const removeErrors =
    options.removeErrors instanceof Map
      ? options.removeErrors
      : new Map(options.removeErrors ?? []);
  const warnings = [];
  const notifications = [];
  const addResults = [...(options.addResults ?? [1])];
  const addCalls = [];
  const registeredBindingNames = options.registeredBindingNames ?? new Map();
  const settings = {
    set_strv(name, value) {
      setCalls.push({ name, value: [...value] });

      if (setErrors.has(name)) {
        const error = setErrors.get(name);
        const resolvedError =
          typeof error === "function" ? error([...value]) : error;

        if (resolvedError) {
          throw resolvedError;
        }
      }

      strv.set(name, [...value]);
    },
  };
  const windowManager = {
    addKeybinding(name, passedSettings, flags, actionModes, handler) {
      addCalls.push({ name, passedSettings, flags, actionModes, handler });
      const result = addResults.shift() ?? 1;

      if (result instanceof Error) {
        throw result;
      }

      return result;
    },
    removeKeybinding(name) {
      removedBindings.push(name);

      if (removeErrors.has(name)) {
        throw removeErrors.get(name);
      }
    },
  };
  const controller = new ProfileBindingController({
    settings,
    windowManager,
    bindingFlags: "flags",
    actionModes: "modes",
    failureAction: options.failureAction ?? "NONE",
    registeredBindingNames,
    pendingRemovalProfileIds: options.pendingRemovalProfileIds,
    pendingRemovalBindingNames: options.pendingRemovalBindingNames,
    warn: (message) => warnings.push(message),
    notify: (message) => notifications.push(message),
  });

  return {
    addCalls,
    controller,
    notifications,
    registeredBindingNames,
    removedBindings,
    setCalls,
    strv,
    warnings,
  };
}

describe("profile binding controller", () => {
  it("skips addKeybinding and keeps registering later profiles when the shortcut mirror write throws", () => {
    const {
      addCalls,
      controller,
      registeredBindingNames,
      strv,
      warnings,
      notifications,
    } = createHarness({
      setErrors: [
        [
          "profile-shortcut-0",
          (value) =>
            value.length > 0 ? new Error("shortcut mirror failed") : null,
        ],
      ],
    });

    const firstResult = controller.registerProfile(
      profile({ id: "p_mirror_fail", shortcut: "<Super>f" }),
      0,
      () => {}
    );
    const secondResult = controller.registerProfile(
      profile({ id: "p_later", shortcut: "<Super>l" }),
      1,
      () => {}
    );

    assert.equal(firstResult, false);
    assert.equal(secondResult, true);
    assert.equal(addCalls.length, 1);
    assert.equal(addCalls[0].name, "profile-shortcut-1");
    assert.equal(registeredBindingNames.has("p_mirror_fail"), false);
    assert.equal(registeredBindingNames.get("p_later"), "profile-shortcut-1");
    assert.deepEqual(strv.get("profile-shortcut-1"), ["<Super>l"]);
    assert.match(warnings[0], /shortcut mirror failed/);
    assert.equal(notifications.length, 1);
  });

  it("clears the slot and does not record bindings when addKeybinding returns the configured failure action", () => {
    const {
      controller,
      registeredBindingNames,
      strv,
      warnings,
      notifications,
    } = createHarness({ addResults: ["NONE"], failureAction: "NONE" });

    const result = controller.registerProfile(
      profile({ id: "p_fail" }),
      3,
      () => {}
    );

    assert.equal(result, false);
    assert.deepEqual(strv.get("profile-shortcut-3"), []);
    assert.equal(registeredBindingNames.has("p_fail"), false);
    assert.equal(warnings.length, 1);
    assert.equal(notifications.length, 1);
  });

  it("clears the slot and does not record bindings when addKeybinding returns zero", () => {
    const { controller, registeredBindingNames, strv } = createHarness({
      addResults: [0],
      failureAction: "NONE",
    });

    const result = controller.registerProfile(
      profile({ id: "p_zero" }),
      4,
      () => {}
    );

    assert.equal(result, false);
    assert.deepEqual(strv.get("profile-shortcut-4"), []);
    assert.equal(registeredBindingNames.has("p_zero"), false);
  });

  it("clears the slot and does not record bindings when addKeybinding throws", () => {
    const {
      controller,
      registeredBindingNames,
      strv,
      warnings,
      notifications,
    } = createHarness({ addResults: [new Error("duplicate accelerator")] });

    const result = controller.registerProfile(
      profile({ id: "p_throw" }),
      5,
      () => {}
    );

    assert.equal(result, false);
    assert.deepEqual(strv.get("profile-shortcut-5"), []);
    assert.equal(registeredBindingNames.has("p_throw"), false);
    assert.match(warnings[0], /duplicate accelerator/);
    assert.equal(notifications.length, 1);
  });

  it("continues registering other profiles after one profile fails", () => {
    const { controller, registeredBindingNames, strv } = createHarness({
      addResults: [0, 11],
      failureAction: "NONE",
    });

    const firstResult = controller.registerProfile(
      profile({ id: "p_fail", shortcut: "<Super>f" }),
      0,
      () => {}
    );
    const secondResult = controller.registerProfile(
      profile({ id: "p_ok", shortcut: "<Super>o" }),
      1,
      () => {}
    );

    assert.equal(firstResult, false);
    assert.equal(secondResult, true);
    assert.deepEqual(strv.get("profile-shortcut-0"), []);
    assert.deepEqual(strv.get("profile-shortcut-1"), ["<Super>o"]);
    assert.equal(registeredBindingNames.has("p_fail"), false);
    assert.equal(registeredBindingNames.get("p_ok"), "profile-shortcut-1");
  });

  it("allows a failed profile to retry successfully on a later registration attempt", () => {
    const { controller, registeredBindingNames, strv } = createHarness({
      addResults: [0, 7],
      failureAction: "NONE",
    });
    const retryProfile = profile({ id: "p_retry", shortcut: "<Super>r" });

    assert.equal(
      controller.registerProfile(retryProfile, 2, () => {}),
      false
    );
    assert.equal(
      controller.registerProfile(retryProfile, 2, () => {}),
      true
    );

    assert.deepEqual(strv.get("profile-shortcut-2"), ["<Super>r"]);
    assert.equal(registeredBindingNames.get("p_retry"), "profile-shortcut-2");
  });

  it("adds retry register actions for runtime profiles without recorded bindings", () => {
    const registeredBindingNames = new Map([["p_bound", "profile-shortcut-0"]]);
    const { controller } = createHarness({ registeredBindingNames });
    const actions = controller.includeMissingRegistrationActions(
      [{ type: "apply-window-update", profileId: "p_bound" }],
      [profile({ id: "p_bound" }), profile({ id: "p_missing" })]
    );

    assert.deepEqual(actions, [
      { type: "apply-window-update", profileId: "p_bound" },
      { type: "register", profileId: "p_missing" },
    ]);
  });

  it("normalizes rebind actions without recorded bindings into register retries", () => {
    const { controller } = createHarness();
    const actions = controller.includeMissingRegistrationActions(
      [{ type: "rebind", profileId: "p_retry" }],
      [profile({ id: "p_retry", shortcut: "<Super>r" })]
    );

    assert.deepEqual(actions, [{ type: "register", profileId: "p_retry" }]);
  });

  it("preserves rebind actions while the old binding is pending removal", () => {
    const registeredBindingNames = new Map([
      ["p_pending", "profile-shortcut-0"],
    ]);
    const { controller } = createHarness({
      registeredBindingNames,
      pendingRemovalProfileIds: new Set(["p_pending"]),
    });
    const actions = controller.includeMissingRegistrationActions(
      [{ type: "rebind", profileId: "p_pending" }],
      [profile({ id: "p_pending", shortcut: "<Super>p" })]
    );

    assert.deepEqual(actions, [{ type: "rebind", profileId: "p_pending" }]);
  });

  it("keeps a pending cleanup handle when removeKeybinding throws and clears it after retry", () => {
    const registeredBindingNames = new Map([
      ["p_bad", "profile-shortcut-0"],
      ["p_ok", "profile-shortcut-1"],
    ]);
    const removeErrors = new Map([
      ["profile-shortcut-0", new Error("remove failed")],
    ]);
    const {
      controller,
      registeredBindingNames: bindings,
      strv,
      warnings,
      removedBindings,
    } = createHarness({ registeredBindingNames, removeErrors });

    strv.set("profile-shortcut-0", ["<Super>b"]);
    strv.set("profile-shortcut-1", ["<Super>o"]);

    assert.equal(controller.unregisterProfile("p_bad"), false);
    assert.equal(bindings.get("p_bad"), "profile-shortcut-0");
    assert.deepEqual(
      controller.includeMissingRegistrationActions(
        [],
        [profile({ id: "p_bad" })]
      ),
      [{ type: "rebind", profileId: "p_bad" }]
    );
    assert.deepEqual(strv.get("profile-shortcut-0"), []);
    assert.match(warnings[0], /remove failed/);

    assert.equal(controller.unregisterProfile("p_ok"), true);
    assert.equal(bindings.has("p_ok"), false);

    removeErrors.delete("profile-shortcut-0");
    assert.equal(controller.unregisterProfile("p_bad"), true);

    assert.deepEqual(removedBindings, [
      "profile-shortcut-0",
      "profile-shortcut-1",
      "profile-shortcut-0",
    ]);
    assert.equal(bindings.has("p_bad"), false);
    assert.deepEqual(controller.includeMissingRegistrationActions([], []), []);
  });

  it("schedules rebind retries for pending removals that remain in runtime profiles", () => {
    const registeredBindingNames = new Map([
      ["p_pending", "profile-shortcut-0"],
    ]);
    const { controller } = createHarness({
      registeredBindingNames,
      removeErrors: [["profile-shortcut-0", new Error("remove failed")]],
    });

    assert.equal(controller.unregisterProfile("p_pending"), false);

    assert.deepEqual(
      controller.includeMissingRegistrationActions(
        [],
        [profile({ id: "p_pending" })]
      ),
      [{ type: "rebind", profileId: "p_pending" }]
    );
  });

  it("schedules unregister retries for pending removals absent from runtime profiles", () => {
    const registeredBindingNames = new Map([
      ["p_pending", "profile-shortcut-0"],
    ]);
    const { controller } = createHarness({
      registeredBindingNames,
      removeErrors: [["profile-shortcut-0", new Error("remove failed")]],
    });

    assert.equal(controller.unregisterProfile("p_pending"), false);
    assert.deepEqual(controller.includeMissingRegistrationActions([], []), [
      { type: "unregister", profileId: "p_pending" },
    ]);
  });

  it("does not register a profile while its old binding is pending removal", () => {
    const registeredBindingNames = new Map([
      ["p_pending", "profile-shortcut-0"],
    ]);
    const {
      addCalls,
      controller,
      registeredBindingNames: bindings,
      warnings,
    } = createHarness({
      registeredBindingNames,
      removeErrors: [["profile-shortcut-0", new Error("remove failed")]],
    });

    assert.equal(controller.unregisterProfile("p_pending"), false);

    const result = controller.registerProfile(
      profile({ id: "p_pending", shortcut: "<Super>p" }),
      0,
      () => {}
    );

    assert.equal(result, false);
    assert.equal(addCalls.length, 0);
    assert.equal(bindings.get("p_pending"), "profile-shortcut-0");
    assert.equal(
      warnings.some((message) => /pending removal/.test(message)),
      true
    );
  });

  it("does not register a replacement profile into a pending-removal binding slot", () => {
    const registeredBindingNames = new Map([
      ["p_old", "profile-shortcut-0"],
    ]);
    const removeErrors = new Map([
      ["profile-shortcut-0", new Error("remove failed")],
    ]);
    const {
      addCalls,
      controller,
      registeredBindingNames: bindings,
      warnings,
    } = createHarness({ registeredBindingNames, removeErrors });

    assert.equal(controller.unregisterProfile("p_old"), false);

    const blockedResult = controller.registerProfile(
      profile({ id: "p_replacement", shortcut: "<Super>r" }),
      0,
      () => {}
    );

    assert.equal(blockedResult, false);
    assert.equal(addCalls.length, 0);
    assert.equal(bindings.has("p_replacement"), false);
    assert.equal(bindings.get("p_old"), "profile-shortcut-0");
    assert.equal(
      warnings.some((message) => /profile-shortcut-0/.test(message)),
      true
    );

    removeErrors.delete("profile-shortcut-0");
    assert.equal(controller.unregisterProfile("p_old"), true);

    const retryResult = controller.registerProfile(
      profile({ id: "p_replacement", shortcut: "<Super>r" }),
      0,
      () => {}
    );

    assert.equal(retryResult, true);
    assert.equal(addCalls.length, 1);
    assert.equal(bindings.has("p_old"), false);
    assert.equal(bindings.get("p_replacement"), "profile-shortcut-0");
  });

  it("does not register a replacement after retry clears a binding still owned by a pending profile", () => {
    const registeredBindingNames = new Map([
      ["p_old", "profile-shortcut-0"],
    ]);
    const removeErrors = new Map([
      ["profile-shortcut-0", new Error("remove failed")],
    ]);
    const {
      addCalls,
      controller,
      registeredBindingNames: bindings,
      removedBindings,
      warnings,
    } = createHarness({ registeredBindingNames, removeErrors });

    assert.equal(controller.unregisterProfile("p_old"), false);

    removeErrors.delete("profile-shortcut-0");
    const result = controller.registerProfile(
      profile({ id: "p_replacement", shortcut: "<Super>r" }),
      0,
      () => {}
    );

    assert.equal(result, false);
    assert.equal(addCalls.length, 0);
    assert.equal(
      removedBindings.filter((name) => name === "profile-shortcut-0").length,
      2
    );
    assert.equal(bindings.has("p_replacement"), false);
    assert.equal(bindings.get("p_old"), "profile-shortcut-0");
    assert.equal(
      warnings.some((message) =>
        /still belongs to a profile pending removal/.test(message)
      ),
      true
    );
  });

  it("invalidates same-generation binding activation before failed unregister cleanup", () => {
    const registeredBindingNames = new Map([
      ["p_pending", "profile-shortcut-0"],
    ]);
    const removeErrors = new Map([
      ["profile-shortcut-0", new Error("remove failed")],
    ]);
    const { controller } = createHarness({
      registeredBindingNames,
      removeErrors,
    });
    let activation = null;

    assert.equal(
      controller.registerProfile(
        profile({ id: "p_pending", shortcut: "<Super>p" }),
        0,
        (nextActivation) => {
          activation = nextActivation;
          return () => {};
        }
      ),
      true
    );
    assert.equal(
      controller.isBindingActive(
        "p_pending",
        activation.bindingName,
        activation.token
      ),
      true
    );

    assert.equal(controller.unregisterProfile("p_pending"), false);

    assert.equal(
      controller.isBindingActive(
        "p_pending",
        activation.bindingName,
        activation.token
      ),
      false
    );
    assert.equal(
      registeredBindingNames.get("p_pending"),
      "profile-shortcut-0"
    );
  });

  it("clears unused profile shortcut slots while preserving registered active slots", () => {
    const registeredBindingNames = new Map([
      ["p_active", "profile-shortcut-1"],
    ]);
    const { controller, strv } = createHarness({ registeredBindingNames });

    strv.set("profile-shortcut-0", ["<Super>stale0"]);
    strv.set("profile-shortcut-1", ["<Super>active"]);
    strv.set("profile-shortcut-2", ["<Super>stale2"]);

    controller.sweepProfileShortcutSlots();

    assert.deepEqual(strv.get("profile-shortcut-0"), []);
    assert.deepEqual(strv.get("profile-shortcut-1"), ["<Super>active"]);
    assert.deepEqual(strv.get("profile-shortcut-2"), []);
  });

  it("sweeps pending-removal slots while preserving active registered slots", () => {
    const registeredBindingNames = new Map([
      ["p_pending", "profile-shortcut-1"],
      ["p_active", "profile-shortcut-2"],
    ]);
    const { controller, strv } = createHarness({
      registeredBindingNames,
      pendingRemovalProfileIds: new Set(["p_pending"]),
    });

    strv.set("profile-shortcut-1", ["<Super>pending"]);
    strv.set("profile-shortcut-2", ["<Super>active"]);

    controller.sweepProfileShortcutSlots();

    assert.deepEqual(strv.get("profile-shortcut-1"), []);
    assert.deepEqual(strv.get("profile-shortcut-2"), ["<Super>active"]);
  });

  it("continues clearing all derived slots when one slot clear throws", () => {
    const { controller, setCalls, strv, warnings } = createHarness({
      setErrors: [["profile-shortcut-0", new Error("slot 0 failed")]],
    });

    strv.set("profile-shortcut-1", ["<Super>b"]);

    controller.clearProfileShortcutSlots();

    assert.equal(setCalls.length, MAX_PROFILE_COUNT);
    assert.deepEqual(setCalls[0], { name: "profile-shortcut-0", value: [] });
    assert.deepEqual(setCalls[MAX_PROFILE_COUNT - 1], {
      name: `profile-shortcut-${MAX_PROFILE_COUNT - 1}`,
      value: [],
    });
    assert.deepEqual(strv.get("profile-shortcut-1"), []);
    assert.match(warnings[0], /profile-shortcut-0/);
    assert.match(warnings[0], /slot 0 failed/);
  });

  it("continues sweeping stale slots when one stale slot clear throws", () => {
    const registeredBindingNames = new Map([
      ["p_active", "profile-shortcut-1"],
    ]);
    const { controller, setCalls, strv, warnings } = createHarness({
      registeredBindingNames,
      setErrors: [["profile-shortcut-0", new Error("stale clear failed")]],
    });

    strv.set("profile-shortcut-0", ["<Super>stale0"]);
    strv.set("profile-shortcut-1", ["<Super>active"]);
    strv.set("profile-shortcut-2", ["<Super>stale2"]);

    controller.sweepProfileShortcutSlots();

    assert.equal(
      setCalls.some((call) => call.name === "profile-shortcut-1"),
      false
    );
    assert.equal(
      setCalls.some((call) => call.name === "profile-shortcut-2"),
      true
    );
    assert.deepEqual(strv.get("profile-shortcut-1"), ["<Super>active"]);
    assert.deepEqual(strv.get("profile-shortcut-2"), []);
    assert.match(warnings[0], /stale clear failed/);
  });

  it("does not record a failed registration when failure slot cleanup throws", () => {
    const { controller, registeredBindingNames, warnings } = createHarness({
      addResults: [0],
      failureAction: "NONE",
      setErrors: [
        [
          "profile-shortcut-6",
          (value) => (value.length === 0 ? new Error("cleanup failed") : null),
        ],
      ],
    });

    const result = controller.registerProfile(
      profile({ id: "p_cleanup", appId: "org.example.Cleanup.desktop" }),
      6,
      () => {}
    );

    assert.equal(result, false);
    assert.equal(registeredBindingNames.has("p_cleanup"), false);
    assert.equal(
      warnings.some((message) => /cleanup failed/.test(message)),
      true
    );
    assert.equal(
      warnings.some((message) => /addKeybinding returned 0/.test(message)),
      true
    );
  });

  it("clears all derived profile shortcut slots on shutdown", () => {
    const { controller, strv } = createHarness();

    strv.set("profile-shortcut-0", ["<Super>a"]);
    strv.set(`profile-shortcut-${MAX_PROFILE_COUNT - 1}`, ["<Super>z"]);

    controller.clearProfileShortcutSlots();

    for (let slot = 0; slot < MAX_PROFILE_COUNT; slot += 1) {
      assert.deepEqual(strv.get(`profile-shortcut-${slot}`), []);
    }
  });

  it("removes and clears all derived profile shortcuts for a fresh enable reset", () => {
    const { controller, removedBindings, setCalls, strv } = createHarness();

    strv.set("profile-shortcut-0", ["<Super>a"]);
    strv.set(`profile-shortcut-${MAX_PROFILE_COUNT - 1}`, ["<Super>z"]);

    controller.resetProfileShortcutBindings();

    assert.equal(removedBindings.length, MAX_PROFILE_COUNT + 1);
    assert.equal(removedBindings[0], "terminal-shortcut");
    assert.equal(removedBindings[1], "profile-shortcut-0");
    assert.equal(
      removedBindings[MAX_PROFILE_COUNT - 1],
      `profile-shortcut-${MAX_PROFILE_COUNT - 2}`
    );
    assert.equal(
      removedBindings[MAX_PROFILE_COUNT],
      `profile-shortcut-${MAX_PROFILE_COUNT - 1}`
    );
    assert.equal(setCalls.length, MAX_PROFILE_COUNT);

    for (let slot = 0; slot < MAX_PROFILE_COUNT; slot += 1) {
      assert.deepEqual(strv.get(`profile-shortcut-${slot}`), []);
    }
  });

  it("continues fresh enable reset when a removeKeybinding slot throws", () => {
    const { controller, removedBindings, strv, warnings } = createHarness({
      removeErrors: [["profile-shortcut-0", new Error("remove failed")]],
    });

    strv.set("profile-shortcut-1", ["<Super>b"]);

    controller.resetProfileShortcutBindings();

    assert.equal(removedBindings.length, MAX_PROFILE_COUNT + 1);
    assert.deepEqual(strv.get("profile-shortcut-1"), []);
    assert.equal(
      warnings.some((message) => /profile-shortcut-0/.test(message)),
      true
    );
    assert.equal(
      warnings.some((message) => /remove failed/.test(message)),
      true
    );
  });

  it("blocks same-slot registration after enable reset fails to remove a stale binding", () => {
    const {
      addCalls,
      controller,
      registeredBindingNames,
      removedBindings,
      warnings,
    } = createHarness({
      removeErrors: [["profile-shortcut-0", new Error("remove failed")]],
    });

    controller.resetProfileShortcutBindings();

    const result = controller.registerProfile(
      profile({ id: "p_new", shortcut: "<Super>n" }),
      0,
      () => {}
    );

    assert.equal(result, false);
    assert.equal(addCalls.length, 0);
    assert.equal(
      removedBindings.filter((name) => name === "profile-shortcut-0").length,
      2
    );
    assert.equal(registeredBindingNames.has("p_new"), false);
    assert.equal(
      warnings.some((message) => /profile-shortcut-0/.test(message)),
      true
    );
    assert.equal(
      warnings.some((message) => /pending removal/.test(message)),
      true
    );
  });

  it("retries stale slot removal before same-slot registration after enable reset", () => {
    const removeErrors = new Map([
      ["profile-shortcut-0", new Error("remove failed")],
    ]);
    const {
      addCalls,
      controller,
      registeredBindingNames,
      removedBindings,
    } = createHarness({ removeErrors });
    const newProfile = profile({ id: "p_new", shortcut: "<Super>n" });

    controller.resetProfileShortcutBindings();

    removeErrors.delete("profile-shortcut-0");
    assert.equal(controller.registerProfile(newProfile, 0, () => {}), true);

    assert.equal(
      removedBindings.filter((name) => name === "profile-shortcut-0").length,
      2
    );
    assert.equal(addCalls.length, 1);
    assert.equal(addCalls[0].name, "profile-shortcut-0");
    assert.equal(registeredBindingNames.get("p_new"), "profile-shortcut-0");
  });

  it("removes the legacy terminal shortcut during a fresh enable reset", () => {
    const { controller, removedBindings } = createHarness();

    controller.resetProfileShortcutBindings();

    assert.equal(removedBindings.includes("terminal-shortcut"), true);
  });

  it("continues fresh enable reset when legacy terminal shortcut removal throws", () => {
    const { controller, removedBindings, strv, warnings } = createHarness({
      removeErrors: [["terminal-shortcut", new Error("legacy remove failed")]],
    });

    strv.set("profile-shortcut-0", ["<Super>a"]);

    controller.resetProfileShortcutBindings();

    assert.equal(removedBindings.includes("terminal-shortcut"), true);
    assert.deepEqual(strv.get("profile-shortcut-0"), []);
    assert.equal(
      warnings.some((message) => /terminal-shortcut/.test(message)),
      true
    );
    assert.equal(
      warnings.some((message) => /legacy remove failed/.test(message)),
      true
    );
  });

  it("removes the legacy terminal shortcut for cleanup without profile slots", () => {
    const { controller, removedBindings } = createHarness();

    assert.equal(controller.removeLegacyTerminalShortcut(), true);

    assert.deepEqual(removedBindings, ["terminal-shortcut"]);
  });

  it("warns when legacy terminal shortcut cleanup removal throws", () => {
    const { controller, removedBindings, warnings } = createHarness({
      removeErrors: [["terminal-shortcut", new Error("legacy remove failed")]],
    });

    assert.equal(controller.removeLegacyTerminalShortcut(), false);

    assert.deepEqual(removedBindings, ["terminal-shortcut"]);
    assert.equal(
      warnings.some((message) => /terminal-shortcut/.test(message)),
      true
    );
    assert.equal(
      warnings.some((message) => /legacy remove failed/.test(message)),
      true
    );
  });
});
