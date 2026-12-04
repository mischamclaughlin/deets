import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { scene } from "../src/watch/scene.ts";
import type { WatchMapping } from "../shared/scene.ts";
import type { WirelessEvent } from "../shared/wireless-sync.ts";
import { callBridge } from "./bridge.ts";
import { createWirelessSender } from "./garmin-wireless.ts";

test("Garmin export reports missing prerequisites and compiler failures, then accepts a retry", async (context) => {
    const fixture = await mkdtemp(join(tmpdir(), "deets-export-diagnostics-"));
    context.after(() => rm(fixture, { force: true, recursive: true }));
    const sdk = join(fixture, "sdk");
    const java = join(fixture, "java");
    const key = join(fixture, "fixture-key.der");
    const compiler = join(sdk, "bin", "monkeyc");
    const javaExecutable = join(java, "bin", "java");
    const overrides = { SDK_ROOT: sdk, JAVA_HOME: java, DEVELOPER_KEY: key };
    const original = Object.fromEntries(Object.keys(overrides).map(name => [name, process.env[name]]));
    Object.assign(process.env, overrides);
    context.after(() => {
        for (const [name, value] of Object.entries(original)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    const health = () => callBridge("health", {});
    const mapped = await callBridge<WatchMapping>("layout", { scene });
    const snapshot = { scene: mapped.scene, mapping: mapped.mapping };
    async function expectError(payload: unknown, message: RegExp) {
        await assert.rejects(callBridge("export", payload), (error: Error) => {
            assert.doesNotMatch(error.message, /private fixture diagnostic|fixture-key\.der/);
            assert(!error.message.includes(fixture));
            assert.match(error.message, message);
            return true;
        });
    }

    assert.deepEqual(await health(), {
        compilerAvailable: false, missingPrerequisites: ["compiler", "java", "signingKey"],
    });
    await expectError({ ...snapshot, mapping: "stale" }, /render the canvas again/);
    await expectError(snapshot, /SDK_ROOT.*JAVA_HOME.*DEVELOPER_KEY.*try Export Garmin again/);

    await mkdir(join(sdk, "bin"), { recursive: true });
    await mkdir(join(java, "bin"), { recursive: true });
    await writeFile(compiler, "#!/bin/sh\necho \"private fixture diagnostic: $JAVA_HOME $*\" >&2\nexit 1\n", { mode: 0o700 });
    await writeFile(javaExecutable, "", { mode: 0o600 });
    assert.deepEqual(await health(), {
        compilerAvailable: false, missingPrerequisites: ["java", "signingKey"],
    });
    await expectError(snapshot, /executable bin\/java.*DEVELOPER_KEY/);

    await chmod(javaExecutable, 0o700);
    await expectError(snapshot, /Generate a Garmin developer signing key/);
    await writeFile(key, "");
    await chmod(compiler, 0o600);
    assert.deepEqual(await health(), { compilerAvailable: false, missingPrerequisites: ["compiler"] });
    await expectError(snapshot, /executable bin\/monkeyc/);
    await chmod(compiler, 0o700);
    assert.deepEqual(await health(), { compilerAvailable: true, missingPrerequisites: [] });
    await expectError(snapshot, /compiler exited with an error.*selected watch.*Java 17.*signing key/);

    await writeFile(compiler, "#!/bin/sh\necho 'WARNING: private fixture diagnostic' >&2\nexit 0\n");
    await expectError(snapshot, /compiler reported warnings/);
    await writeFile(compiler, "#!/bin/sh\nexit 0\n");
    await expectError(snapshot, /compiler produced no programme/);


    if (process.platform !== "win32") {
        const marker = join(fixture, "compile-started");
        await writeFile(compiler, `#!/bin/sh
printf '%s' "$PWD" > "${marker}"
sleep 60
`);
        const controller = new AbortController();
        const stopped = assert.rejects(callBridge("wireless-export", snapshot, controller.signal), { name: "AbortError" });
        try {
            let project: string | undefined;
            const deadline = Date.now() + 10_000;
            while (!project && Date.now() < deadline) {
                project = await readFile(marker, "utf8").catch(() => undefined);
                if (!project) await delay(20);
            }
            assert.ok(project, "the compiler must start before it is cancelled");
            controller.abort();
            await stopped;
            await assert.rejects(stat(project), { code: "ENOENT" });
        } finally {
            controller.abort();
            await stopped;
        }
    }

    // The export arguments put the output after -o. Return a recognisable fixture programme.
    await writeFile(compiler, "#!/bin/sh\nwhile [ \"$1\" != -o ]; do shift; done\nprintf 'fixture programme' > \"$2\"\n");
    const retry = await callBridge<{ application: string; mapping: string }>("export", snapshot);
    assert.equal(retry.mapping, snapshot.mapping);
    assert.equal(Buffer.from(retry.application, "base64").toString(), "fixture programme");

    await context.test("Bluetooth confirmation requires the compiled revision's ID", async () => {
        // A stand-in for monkeyc writes the application ID from its input manifest as the programme.
        await writeFile(compiler, String.raw`#!/bin/sh
while [ "$1" != -o ]; do shift; done
sed -n 's/.*<iq:application id="\([a-f0-9]*\)".*/\1/p' manifest.xml > "$2"
`);
        const previous = await callBridge<{ application: string; applicationID: string }>("wireless-export", snapshot);
        const previousID = Buffer.from(previous.application, "base64").toString().trim();
        assert.match(previousID, /^[a-f0-9]{32}$/);
        assert.equal(previous.applicationID, previousID);

        const next = await callBridge<WatchMapping>("layout", { scene: { ...mapped.scene, background: 0x24273a } });
        assert.equal(next.scene.name, mapped.scene.name);
        const watch = { id: "01234567-1234-1234-1234-0123456789ab", name: "Test watch",
            product: 4313, unit: 123456, firmware: "28.10" };
        const payload = { scene: next.scene, mapping: next.mapping, watch, pair: false };

        async function send(inventory: (nextID: string) => object) {
            let programme: Buffer;
            const events: WirelessEvent[] = [];
            const sender = createWirelessSender(work => work(), {
                build: async () => undefined,
                start: () => ({
                    exit: Promise.resolve(0),
                    sendProgramme: bytes => { programme = bytes; },
                    async *events() {
                        yield { event: "ready", value: watch };
                        const nextID = programme.toString().trim();
                        assert.match(nextID, /^[a-f0-9]{32}$/);
                        assert.notEqual(nextID, previousID);
                        yield { event: "progress", value: programme.length };
                        yield { event: "result", value: { syncAcknowledged: true, ...inventory(nextID) } };
                    },
                    dispose: async () => undefined,
                }),
            });
            await sender.send(payload, event => events.push(event), new AbortController().signal);
            return events.at(-1);
        }

        const complete = { phase: "complete", syncAcknowledged: true, designName: next.scene.name };
        const faceNames = [next.scene.name];
        assert.deepEqual(await send(() => ({ faceIDs: [previousID], faceNames })), { ...complete, face: "missing" });
        assert.deepEqual(await send(nextID => ({ faceIDs: [previousID, nextID] })), { ...complete, face: "listed" });
        assert.deepEqual(await send(() => ({ faceNames })), complete);
    });
});
