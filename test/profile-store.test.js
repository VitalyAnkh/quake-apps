/* eslint jsdoc/require-jsdoc: off */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    DEFAULT_PROFILE_WINDOW,
    createDefaultProfile,
    loadProfiles,
    serializeProfiles,
} from '../src/profile-store.js';

describe('profile-store', () => {
    it('returns an empty list and diagnostic for invalid JSON', () => {
        const diagnostics = [];
        const profiles = loadProfiles('{not json', {
            warn: message => diagnostics.push(message),
        });

        assert.deepEqual(profiles, []);
        assert.equal(diagnostics.length, 1);
        assert.match(diagnostics[0], /Invalid profiles JSON/);
    });

    it('normalizes missing optional fields with defaults', () => {
        const profiles = loadProfiles(
            JSON.stringify([
                {
                    id: 'p_1',
                    appId: 'org.gnome.Nautilus.desktop',
                    shortcut: '<Super>n',
                },
            ])
        );

        assert.equal(profiles.length, 1);
        assert.equal(profiles[0].id, 'p_1');
        assert.equal(profiles[0].appId, 'org.gnome.Nautilus.desktop');
        assert.equal(profiles[0].shortcut, '<Super>n');
        assert.equal(profiles[0].launchArgs, '');
        assert.equal(profiles[0].enabled, true);
        assert.deepEqual(profiles[0].window, DEFAULT_PROFILE_WINDOW);
    });

    it('preserves stable ids and known future fields during normalization', () => {
        const profiles = loadProfiles(
            JSON.stringify([
                {
                    id: 'p_keep',
                    appId: 'org.example.App.desktop',
                    shortcut: '<Super>a',
                    customFutureField: 'kept',
                    window: {
                        verticalSize: 60,
                        monitorMode: 'current',
                    },
                },
            ])
        );

        assert.equal(profiles[0].id, 'p_keep');
        assert.equal(profiles[0].customFutureField, 'kept');
        assert.equal(profiles[0].window.verticalSize, 60);
        assert.equal(profiles[0].window.monitorMode, 'current');
        assert.equal(profiles[0].window.horizontalSize, 100);
    });

    it('serializes normalized profiles as formatted JSON', () => {
        const profile = createDefaultProfile({
            id: 'p_roundtrip',
            appId: 'org.example.App.desktop',
            shortcut: '<Super>r',
        });
        const raw = serializeProfiles([profile]);
        const profiles = loadProfiles(raw);

        assert.match(raw, /\n {4}"id": "p_roundtrip"/);
        assert.deepEqual(profiles, [profile]);
    });
});
