// SPDX-License-Identifier: LGPL-3.0-or-later
// Copyright 2026 Quake Apps contributors

import { MAX_PROFILE_COUNT } from "./profile-store.js";

/**
 * Session-only identities. Never keep an app, window, actor or launch command.
 * Each row is [profileId, appId, pid, processStartTicks].
 */
export class ClientRegistry {
    /**
     * @param {Array} rows - Previous session records.
     * @param {Function} save - Persist the bounded snapshot on change.
     */
    constructor(rows, save) {
        this._clients = new Map();
        this._save = save;
        if (!Array.isArray(rows) || rows.length > MAX_PROFILE_COUNT) return;
        for (const row of rows) {
            if (!Array.isArray(row) || row.length !== 4) continue;
            const [id, appId, pid, start] = row;
            if (typeof id !== "string" || !id || typeof appId !== "string" || !appId ||
                !Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff ||
                typeof start !== "string" || !/^\d+$/.test(start)) continue;
            this._clients.set(id, { appId, pid, start });
        }
    }

    /**
     * @param {object} profile - Profile requesting an ordinary launch.
     * @returns {object|null} Identity for this exact application, if known.
     */
    lookup(profile) {
        const client = this._clients.get(profile.id);
        return client && client.appId === profile.appId && !profile.launchArgs.trim()
            ? client : null;
    }

    /**
     * Drop removed or repurposed profile records, not temporarily disabled ones.
     *
     * @param {object[]} profiles - All configured profiles, including disabled ones.
     */
    reconcile(profiles) {
        const valid = new Set(profiles.filter(p => this.lookup(p)).map(p => p.id));
        const previous = this._clients.size;
        for (const id of this._clients.keys()) {
            if (!valid.has(id)) this._clients.delete(id);
        }
        if (previous !== this._clients.size) this._persist();
    }

    /**
     * @param {object} profile - Profile that owns the window.
     * @param {object|null} client - Process identity, or null after process exit.
     */
    remember(profile, client) {
        if (profile.launchArgs.trim()) return;
        const previous = this.lookup(profile);
        if (!client) {
            if (!previous) return;
            this._clients.delete(profile.id);
        } else {
            if (previous?.pid === client.pid && previous.start === client.start) return;
            if (this._clients.size >= MAX_PROFILE_COUNT && !this._clients.has(profile.id)) return;
            this._clients.set(profile.id, {
                appId: profile.appId, pid: client.pid, start: client.start,
            });
        }
        this._persist();
    }

    /**
     * @returns {Array} Scalar identities only, detached from this generation.
     */
    snapshot() {
        return Array.from(this._clients, ([id, { appId, pid, start }]) =>
            [id, appId, pid, start]);
    }

    /** A failed cache write must not prevent attaching a live window. */
    _persist() {
        try {
            this._save(this.snapshot());
        } catch (error) {
            console.warn(`Quake Apps: could not save session identities: ${error}`);
        }
    }
}
