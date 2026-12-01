import test from 'node:test';
import assert from 'node:assert/strict';
import { listWirelessFaces, removeWirelessFace, sendWirelessDesign } from '../src/watch/api.ts';
import type { WirelessEvent } from '../shared/wireless-sync.ts';
import { scene } from '../src/watch/scene.ts';
import { defaultGrid } from '../src/watch/grid.ts';
import { withWirelessFacePreviews } from '../src/watch/wireless-face-previews.ts';

const watch = { id: '967109af-e6f4-43dc-a515-bdccfac20d62', name: 'EPIX PRO - 47mm' };
const design = { scene, grid: defaultGrid };

function events(...parts: string[]) {
    return new Response(new ReadableStream({
        start(controller) {
            for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
            controller.close();
        },
    }));
}

test('send captures the full clicked design before requesting its native mapping', async (context) => {
    const currentScene = structuredClone(scene);
    const first = currentScene.elements[0];
    const second = { ...first, id: 'second-clock' };
    currentScene.elements.push(second);
    const current = {
        scene: { ...currentScene, nightBackground: 0x102039 },
        grid: { ...defaultGrid, visible: false },
        layout: {
            lockedIds: [first.id],
            groups: [{ id: 'clock', name: 'Clock', elementIds: [first.id, second.id] }],
        },
    };
    const original = structuredClone(current);
    const mapped = { ...original.scene, name: 'Running Day', edgeInset: 7 };
    const requests: { path: string; payload: unknown }[] = [];
    const progress: WirelessEvent[] = [];
    context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
        requests.push({ path, payload: JSON.parse(options.body as string) });
        if (path.endsWith('/layout')) {
            current.scene.edgeInset = 99;
            current.scene.nightBackground = 0;
            current.scene.name = 'Next draft';
            current.grid.visible = true;
            current.layout.lockedIds.pop();
            current.layout.groups[0].name = 'New group';
            return Response.json({ scene: mapped, mapping: 'validated-token' });
        }
        return events('{"phase":"compiling"}\n{"phase":"trans', 'ferring","bytes":5,"total":5}\n',
            '{"phase":"complete","syncAcknowledged":true,"designName":"Running Day","face":"listed"}\n');
    });
    await sendWirelessDesign(current, watch, true, (event) => progress.push(event));
    assert.deepEqual(requests, [
        { path: '/api/garmin/layout', payload: { scene: original.scene, night: false } },
        { path: '/api/garmin/wireless/send', payload: { ...original, scene: mapped, mapping: 'validated-token', watch, pair: true } },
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
    await assert.rejects(sendWirelessDesign(design, watch, true, () => assert.fail("Unexpected transfer event")), /The scene could not be mapped\./);
    assert.equal(fetch.mock.callCount(), 1);
});

test('receiving all transfer bytes without a result is an interrupted send', async (context) => {
    context.mock.method(globalThis, 'fetch', async (path: string) => path.endsWith('/layout')
        ? Response.json({ scene, mapping: 'validated-token' })
        : events('{"phase":"transferring","bytes":5,"total":5}\n'));
    await assert.rejects(sendWirelessDesign(design, watch, true, () => undefined), /before reporting a transfer result/);
});

test('cancelling during native mapping prevents a late wireless send', async (context) => {
    const controller = new AbortController();
    const fetch = context.mock.method(globalThis, 'fetch', async () => {
        controller.abort();
        return Response.json({ scene, mapping: 'validated-token' });
    });
    await assert.rejects(
        sendWirelessDesign(design, watch, true, () => assert.fail('Unexpected transfer event'), controller.signal),
        { name: 'AbortError' },
    );
    assert.equal(fetch.mock.callCount(), 1);
});

test('cancelling a wireless send closes its reader and ignores buffered completion', async (context) => {
    const controller = new AbortController();
    let closeResponse!: () => void;
    const closed = new Promise<void>((resolve) => { closeResponse = resolve; });
    const progress: WirelessEvent[] = [];
    context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
        assert.equal(options.signal, controller.signal);
        if (path.endsWith('/layout')) return Response.json({ scene, mapping: 'validated-token' });
        return new Response(new ReadableStream({
            start(stream) {
                stream.enqueue(new TextEncoder().encode(
                    '{"phase":"transferring","bytes":3,"total":5}\n' +
                    '{"phase":"complete","syncAcknowledged":true,"designName":"Deets","face":"listed"}\n',
                ));
            },
            cancel: closeResponse,
        }));
    });
    await assert.rejects(sendWirelessDesign(design, watch, true, (event) => {
        progress.push(event);
        controller.abort();
    }, controller.signal), { name: 'AbortError' });
    await closed;
    assert.deepEqual(progress, [{ phase: 'transferring', bytes: 3, total: 5 }]);
});

test('cancelling while waiting for a Bluetooth response unblocks the send', { timeout: 2000 }, async (context) => {
    const controller = new AbortController();
    let receiveFirstEvent!: () => void;
    const firstEvent = new Promise<void>((resolve) => { receiveFirstEvent = resolve; });
    let closed = false;
    context.mock.method(globalThis, 'fetch', async (path: string) => path.endsWith('/layout')
        ? Response.json({ scene, mapping: 'validated-token' })
        : new Response(new ReadableStream({
            start(stream) {
                stream.enqueue(new TextEncoder().encode('{"phase":"connecting"}\n'));
            },
            cancel() { closed = true; },
        })));
    const rejected = assert.rejects(
        sendWirelessDesign(design, watch, true, receiveFirstEvent, controller.signal),
        { name: 'AbortError' },
    );
    await firstEvent;
    controller.abort();
    await rejected;
    assert.ok(closed);
});


test('scan designs sends only the remembered watch and preserves duplicate names', async (context) => {
    const remembered = { ...watch, product: 4313, unit: 213, firmware: '27.18' };
    const signal = new AbortController().signal;
    const faces = [
        { name: 'Running Day', id: 'a'.repeat(32), removable: true },
        { name: 'Running Day', id: 'b'.repeat(32), removable: true },
        { name: 'Running Night', removable: false },
    ];
    context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
        assert.equal(path, '/api/garmin/wireless/faces');
        assert.equal(options.method, 'POST');
        assert.deepEqual(JSON.parse(options.body as string), { watch: remembered });
        assert.equal(options.signal, signal);
        return Response.json(faces);
    });
    assert.deepEqual(await listWirelessFaces(remembered, signal), faces);
});

test('scan designs rejects malformed inventory responses', async (context) => {
    const remembered = { ...watch, product: 4313, unit: 213, firmware: '27.18' };
    context.mock.method(globalThis, 'fetch', async () => Response.json(['Running Day', 2]));
    await assert.rejects(listWirelessFaces(remembered), /invalid face list/);
});

test('removal uses an exact watch-face ID and returns the refreshed list', async (context) => {
    const remembered = { ...watch, product: 4313, unit: 213, firmware: '27.18' };
    const faceID = 'a'.repeat(32);
    const retained = [{ name: 'Running Day', id: 'b'.repeat(32), removable: true }];
    context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
        assert.equal(path, '/api/garmin/wireless/remove');
        assert.equal(options.method, 'POST');
        assert.deepEqual(JSON.parse(options.body as string), { watch: remembered, faceID });
        return Response.json(retained);
    });
    assert.deepEqual(await removeWirelessFace(remembered, faceID), retained);
});

test('watch-face previews follow the installed ID even when revisions have the same name', (context) => {
    const id = 'b'.repeat(32);
    const preview = 'data:image/png;base64,cHJldmlldw==';
    context.mock.getter(globalThis, 'localStorage', () => ({
        getItem: () => JSON.stringify({ [id]: preview, ['c'.repeat(32)]: 'data:text/html,invalid' }),
    }));
    const faces = [
        { id: 'a'.repeat(32), name: 'Running Day', removable: true },
        { id, name: 'Running Day', removable: true },
        { id: 'c'.repeat(32), name: 'Running Night', removable: true },
        { name: 'Built-in', removable: false },
    ];
    assert.deepEqual(withWirelessFacePreviews(faces).map(face => face.preview), [undefined, preview, undefined, undefined]);
});
