import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startWirelessRelay, wirelessChunkLimit, wirelessChunkSize } from './wireless-relay.ts'

test('HTTPS watch transfer survives interrupted delivery, superseding sends and relay restart', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'deets-relay-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const keyFile = join(directory, 'tls.key')
  const certFile = join(directory, 'tls.pem')
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1',
    '-subj', '/CN=localhost', '-keyout', keyFile, '-out', certFile,
  ], { stdio: 'ignore' })
  const stateFile = join(directory, 'state.json')
  const adminToken = randomBytes(32).toString('base64url')
  const watchToken = randomBytes(32).toString('base64url')
  const device = 'epix2pro47mm'
  const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)])
  const options = { adminToken, stateFile, tls: { cert, key }, adminPort: 0, httpsPort: 0, httpsHost: '127.0.0.1' }
  let relay = await startWirelessRelay(options)
  context.after(() => relay.close())

  const admin = async (path: string, method = 'GET', payload?: object, token = adminToken) => {
    const response = await fetch('http://127.0.0.1:' + relay.adminPort + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    })
    return { statusCode: response.status, body: await response.json() }
  }
  const watch = (path: string, token = watchToken) => new Promise<{
    statusCode: number | undefined
    body: unknown
  }>((resolve, reject) => {
    const outgoing = request({
      hostname: '127.0.0.1',
      port: relay.httpsPort,
      servername: 'localhost',
      ca: cert,
      path,
      headers: { Authorization: 'Bearer ' + token },
    }, (response) => {
      response.setEncoding('utf8')
      let body = ''
      response.on('data', (chunk: string) => { body += chunk })
      response.on('end', () => {
        try {
          resolve({ statusCode: response.statusCode, body: JSON.parse(body) })
        } catch (error) {
          reject(error)
        }
      })
      response.on('error', reject)
    })
    outgoing.on('error', reject)
    outgoing.end()
  })
  const poll = (applied = 0, revision = 0, index = 0, rejected = 0) =>
    watch('/v1/watch?applied=' + applied + '&revision=' + revision + '&index=' + index + '&rejected=' + rejected)

  assert.equal((await admin('/v1/status', 'GET', undefined, watchToken)).statusCode, 401)
  assert.equal((await admin('/v1/watch', 'GET')).statusCode, 404)
  assert.equal((await watch('/v1/status', adminToken)).statusCode, 404)
  assert.equal((await poll()).statusCode, 401)

  const registered = await admin('/v1/pair', 'PUT', { device, watchToken })
  assert.equal(registered.statusCode, 200)
  const { pairingId } = registered.body
  assert.deepEqual(registered.body, { pairingId, device, connected: false, latestRevision: 0, appliedRevision: 0, rejectedRevision: 0 })
  assert.deepEqual(await admin('/v1/pair', 'PUT', { device, watchToken }), registered)
  assert.equal((await admin('/v1/pair', 'PUT', { device, watchToken: randomBytes(32).toString('hex') })).statusCode, 409)
  assert.deepEqual((await poll()).body, { revision: 0, count: 0, index: 0, chunk: '' })
  assert.equal((await admin('/v1/status')).body.connected, true)

  const send = (chunks: string[], id = pairingId) => admin('/v1/design', 'POST', { device, pairingId: id, chunks })
  const first = 'A'.repeat(wirelessChunkSize)
  const second = 'C'.repeat(wirelessChunkSize)
  const revision1 = await send([first, 'BBBB'])
  assert.equal(revision1.statusCode, 200)
  assert.equal(revision1.body.latestRevision, 1)
  assert.equal(revision1.body.appliedRevision, 0)
  const firstChunk = { revision: 1, count: 2, index: 0, chunk: first }
  assert.deepEqual((await poll()).body, firstChunk)
  assert.deepEqual((await poll()).body, firstChunk)
  assert.deepEqual((await poll(0, 1, 1)).body, { revision: 1, count: 2, index: 1, chunk: 'BBBB' })
  assert.equal((await poll(0, 1, 2)).statusCode, 400)
  assert.equal((await poll(2)).statusCode, 409)
  assert.equal((await admin('/v1/status')).body.appliedRevision, 0)

  await relay.close()
  relay = await startWirelessRelay(options)
  assert.deepEqual((await poll(0, 1, 1)).body, { revision: 1, count: 2, index: 1, chunk: 'BBBB' })
  assert.equal((await send(['A'.repeat(wirelessChunkSize + 1)])).statusCode, 413)
  assert.equal((await send(Array<string>(wirelessChunkLimit + 1).fill('AAAA'))).statusCode, 413)
  assert.equal((await send(['bad chunk'])).statusCode, 413)
  assert.equal((await send(['AAAA'], 'stale pairing')).statusCode, 409)
  assert.equal((await admin('/v1/status')).body.latestRevision, 1)

  assert.equal((await send([second, 'DDDD'])).body.latestRevision, 2)
  assert.deepEqual((await poll(0, 1, 1)).body, { revision: 2, count: 2, index: 0, chunk: second })
  assert.equal((await admin('/v1/status')).body.appliedRevision, 0)
  assert.deepEqual((await poll(1)).body, { revision: 2, count: 2, index: 0, chunk: second })
  assert.equal((await admin('/v1/status')).body.appliedRevision, 0)
  assert.deepEqual((await poll(1, 2, 1)).body, { revision: 2, count: 2, index: 1, chunk: 'DDDD' })
  assert.deepEqual((await poll(2)).body, { revision: 2, count: 0, index: 0, chunk: '' })
  assert.deepEqual((await poll(2)).body, { revision: 2, count: 0, index: 0, chunk: '' })
  assert.equal((await admin('/v1/status')).body.appliedRevision, 2)
  const saved = await readFile(stateFile, 'utf8')
  assert.ok(!saved.includes(watchToken))
  assert.ok(!saved.includes(adminToken))
  assert.equal((await stat(stateFile)).mode & 0o777, 0o600)

  await relay.close()
  relay = await startWirelessRelay(options)
  assert.equal((await admin('/v1/status')).body.appliedRevision, 2)
  const submissions = await Promise.all([send(['EEEE']), send(['FFFF'])])
  assert.deepEqual(submissions.map((entry) => entry.body.latestRevision).sort(), [3, 4])
  const acceptedLast = submissions[0].body.latestRevision === 4 ? 'EEEE' : 'FFFF'
  assert.deepEqual((await poll(2, 3)).body, { revision: 4, count: 1, index: 0, chunk: acceptedLast })

  assert.deepEqual((await poll(2, 0, 0, 4)).body, { revision: 4, count: 0, index: 0, chunk: '' })
  assert.equal((await admin('/v1/status')).body.rejectedRevision, 4)
  assert.equal((await admin('/v1/status')).body.appliedRevision, 2)

  assert.equal((await admin('/v1/pair?pairingId=stale', 'DELETE')).statusCode, 409)
  assert.equal((await admin('/v1/pair?pairingId=' + pairingId, 'DELETE')).body.device, null)
  assert.equal((await poll(2)).statusCode, 401)
  const replacement = await admin('/v1/pair', 'PUT', { device, watchToken: randomBytes(32).toString('base64url') })
  assert.notEqual(replacement.body.pairingId, pairingId)
  assert.equal((await send(['GGGG'])).statusCode, 409)
  assert.equal((await send(['HHHH'], replacement.body.pairingId)).body.latestRevision, 5)
})
