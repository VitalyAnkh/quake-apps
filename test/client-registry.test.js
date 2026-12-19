// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright 2026 Quake Apps contributors
import assert from "node:assert/strict";
import { it } from "node:test";
import { ClientRegistry } from "../src/client-registry.js";
import { MAX_PROFILE_COUNT } from "../src/profile-store.js";

const profile = { id: "a", appId: "test.desktop", launchArgs: "" };
const second = { ...profile, id: "b", appId: "other.desktop" };
const client = { pid: 32, start: "10581234567890123" };

it("round trips only per-profile identities and avoids redundant writes", () => {
    const writes = [];
    const registry = new ClientRegistry(null, rows => writes.push(rows));
    registry.remember(profile, { ...client, title: "do not store" });
    registry.remember(profile, client);
    registry.remember(second, { pid: 33, start: "301" });
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], [
        ["a", "test.desktop", 32, client.start],
        ["b", "other.desktop", 33, "301"],
    ]);
    const restored = new ClientRegistry(writes[1], rows => writes.push(rows));
    restored.reconcile([second, { ...profile, enabled: false }]);
    assert.equal(restored.lookup(profile).start, client.start);
    assert.equal(restored.lookup(second).pid, 33);
    assert.equal(writes.length, 2);
    restored.remember(second, null);
    restored.reconcile([]);
    assert.deepEqual(writes[3], []);
});

it("invalidates deleted, reassigned and custom-launch profiles", () => {
    for (const next of [second, { ...profile, appId: "changed" }, { ...profile, launchArgs: "--new" }]) {
        const registry = new ClientRegistry([], () => {});
        registry.remember(profile, client);
        assert.equal(registry.lookup(next), null);
        registry.reconcile([next]);
        assert.equal(registry.lookup(profile), null);
    }
});

it("rejects malformed and oversized snapshots", () => {
    const row = ["a", "test.desktop", 32, "301"];
    for (const rows of [null, {}, [null], [row.slice(0, 3)], [["a", "test.desktop", -1, "301"]],
        [["a", "test.desktop", 2, "not ticks"]], Array(MAX_PROFILE_COUNT + 1).fill(row)]) {
        assert.equal(new ClientRegistry(rows, () => {}).lookup(profile), null);
    }
});
