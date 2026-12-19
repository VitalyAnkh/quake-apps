// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright 2026 Quake Apps contributors
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const source = readFileSync("src/shell-patch-coordinator.js", "utf8")
    .replace(/^import .*;$/gm, "")
    .replace("export class", "class");

/**
 * Model Shell's skip consumption without relying on the engine's stack format.
 *
 * @returns {object} Isolated window manager and managed actor.
 */
function fixture() {
    const wm = {
        skipped: new Set(),
        _shouldAnimateActor(actor, types) {
            return !this.skipped.delete(actor) && types.includes("normal");
        },
    };
    const Coordinator = new Function("Main", "Clutter",
        `${source}\nreturn ShellPatchCoordinator;`)({ wm }, { AnimationMode: {} });
    const coordinator = new Coordinator();
    const actor = { height: 160, ease() {} };
    coordinator.install();
    coordinator.registerActor(actor, 0);
    coordinator._shouldUseManagedCloseAnimation = candidate => candidate === actor;
    return { wm, coordinator, actor };
}

it("lets Shell consume a coalesced skip before overriding close effects", () => {
    const { wm, actor } = fixture();
    const originalEase = actor.ease;
    wm.skipped.add(actor);
    assert.equal(wm._shouldAnimateActor(actor, ["normal"]), false);
    assert.equal(wm.skipped.size, 0);
    assert.equal(actor.ease, originalEase);
    assert.equal(wm._shouldAnimateActor(actor, []), false);
    assert.equal(actor.ease, originalEase);
});

it("leaves the original effect decision intact for unrelated actors", () => {
    const { wm, coordinator, actor } = fixture();
    coordinator.unregisterActor(actor);
    const originalEase = actor.ease;
    coordinator._shouldUseManagedCloseAnimation = () => false;
    assert.equal(wm._shouldAnimateActor(actor, ["normal"]), true);
    assert.equal(actor.ease, originalEase);
});

for (const finished of [false, true]) {
    it(`preserves Shell's close cleanup when finished is ${finished}`, () => {
        const { wm, actor, coordinator } = fixture();
        const stopped = [];
        const complete = [];
        const ease = params => {
            assert.equal(actor.ease, ease);
            assert.equal(params.translation_y, -actor.height);
            assert.equal(params.duration, 0);
            coordinator.unregisterActor(actor);
            params.onStopped(finished);
            if (finished) params.onComplete?.();
        };
        actor.ease = ease;
        assert.equal(wm._shouldAnimateActor(actor, ["normal"]), true);
        actor.ease({
            onStopped: result => stopped.push(result),
            onComplete: () => complete.push("complete"),
        });
        assert.deepEqual(stopped, [finished]);
        assert.deepEqual(complete, finished ? ["complete"] : []);
        assert.equal(actor.ease, ease);
    });
}
