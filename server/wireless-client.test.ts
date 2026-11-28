import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWirelessDesign } from '../src/watch/api.ts';
import type { WirelessEvent } from '../shared/wireless-sync.ts';
import { scene } from '../src/watch/scene.ts';

const watch = { id: '967109af-e6f4-43dc-a515-bdccfac20d62', name: 'EPIX PRO - 47mm' };

function events(...parts: string[]) {
    return new Response(new ReadableStream({
        start(controller) {
            for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
            controller.close();
        },
    }));
}

test('send captures the clicked scene and its native mapping without editor annotations', async (context) => {
    const current = { ...structuredClone(scene), nightBackground: 0x102039 };
    const original = structuredClone(current);
    const mapped = { ...current, name: 'Running Day', edgeInset: 7 };
    const requests: { path: string; payload: unknown }[] = [];
    const progress: WirelessEvent[] = [];
    context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
        requests.push({ path, payload: JSON.parse(options.body as string) });
        if (path.endsWith('/layout')) {
            current.edgeInset = 99;
            current.nightBackground = 0;
            current.name = 'Next draft';
            return Response.json({ scene: mapped, mapping: 'validated-token' });
        }
        return events('{"phase":"compiling"}\n{"phase":"trans', 'ferring","bytes":5,"total":5}\n',
            '{"phase":"complete","syncAcknowledged":true,"designName":"Running Day","face":"listed"}\n');
    });
    await sendWirelessDesign(current, watch, true, (event) => progress.push(event));
    assert.deepEqual(requests, [
        { path: '/api/garmin/layout', payload: { scene: original, night: false } },
        { path: '/api/garmin/wireless/send', payload: { scene: mapped, mapping: 'validated-token', watch, pair: true } },
    ]);
    assert.deepEqual(progress, [
        { phase: 'compiling' },
        { phase: 'transferring', bytes: 5, total: 5 },
        { phase: 'complete', syncAcknowledged: true, designName: 'Running Day', face: 'listed' },
    ]);
});

test('a failed native mapping prevents the wireless send', async (context) => {
    const fetch = context.mock.method(globalThis, 'fetch', async () =>
        Response.json({ error: 'The scene could not be mapped.' }, { status: 400 }));
    await assert.rejects(sendWirelessDesign(scene, watch, true, () => assert.fail("Unexpected transfer event")), /The scene could not be mapped\./);
    assert.equal(fetch.mock.callCount(), 1);
});

test('receiving all transfer bytes without a result is an interrupted send', async (context) => {
    context.mock.method(globalThis, 'fetch', async (path: string) => path.endsWith('/layout')
        ? Response.json({ scene, mapping: 'validated-token' })
        : events('{"phase":"transferring","bytes":5,"total":5}\n'));
    await assert.rejects(sendWirelessDesign(scene, watch, true, () => undefined), /before reporting a transfer result/);
});
