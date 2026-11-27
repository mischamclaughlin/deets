import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWirelessDesign } from '../src/watch/api.ts';
import { scene } from '../src/watch/scene.ts';

const pairingId = '967109af-e6f4-43dc-a515-bdccfac20d62';

test('send captures the clicked scene and its native mapping without editor annotations', async (context) => {
    const current = structuredClone(scene);
    const original = structuredClone(current);
    const mapped = { ...current, edgeInset: 7 };
    const status = { pairingId, device: scene.device, configured: true, supportedDevices: [scene.device],
        connected: true, latestRevision: 2, appliedRevision: 1, rejectedRevision: 0 };
    const requests: { path: string; payload: unknown }[] = [];
    context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
        requests.push({ path, payload: JSON.parse(options.body as string) });
        if (path.endsWith('/layout')) {
            current.edgeInset = 99;
            return Response.json({ scene: mapped, mapping: 'validated-token' });
        }
        return Response.json(status);
    });
    assert.deepEqual(await sendWirelessDesign(current, pairingId), status);
    assert.deepEqual(requests, [
        { path: '/api/garmin/layout', payload: { scene: original, night: false } },
        { path: '/api/garmin/wireless/send', payload: { scene: mapped, mapping: 'validated-token', pairingId } },
    ]);
});

test('a failed native mapping prevents the wireless send', async (context) => {
    const fetch = context.mock.method(globalThis, 'fetch', async () =>
        Response.json({ error: 'The scene could not be mapped.' }, { status: 400 }));
    await assert.rejects(sendWirelessDesign(scene, pairingId), /The scene could not be mapped\./);
    assert.equal(fetch.mock.callCount(), 1);
});
