import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import type { ServerOptions } from 'node:https'
import type { Server } from 'node:net'
import { dirname, resolve } from 'node:path'
import devices from '../shared/wireless-devices.json' with { type: 'json' }
import limits from '../shared/wireless-limits.json' with { type: 'json' }

export const wirelessChunkSize = limits.chunkBytes * 4 / 3
export const wirelessChunkLimit = limits.maxChunks
const requestLimit = wirelessChunkSize * wirelessChunkLimit + 1024
const revisionLimit = 0x7fffffff
const tokenPattern = /^(?:[A-Za-z0-9_-]{43}|[a-fA-F0-9]{64})$/
const hashPattern = /^[a-f0-9]{64}$/
const idPattern = /^[a-f0-9-]{36}$/
const chunkPattern = /^[A-Za-z0-9+/=]+$/

interface Pairing {
  device: string
  pairingId: string
  watchHash: string
  connected: boolean
  appliedRevision: number
  rejectedRevision: number
  design: { revision: number; chunks: string[] } | null
}

interface RelayState {
  version: 1
  sequence: number
  pairing: Pairing | null
}

interface RelayOptions {
  adminToken: string
  stateFile: string
  tls: ServerOptions
  adminPort: number
  httpsPort: number
  httpsHost: string
}

class RequestError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= revisionLimit
}

function validChunks(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= wirelessChunkLimit &&
    value.every((chunk: unknown, index) => typeof chunk === 'string' && chunk.length <= wirelessChunkSize &&
      chunk.length >= 4 && chunk.length % 4 === 0 && chunkPattern.test(chunk) &&
      (index === value.length - 1 || chunk.length === wirelessChunkSize) &&
      Buffer.from(chunk, 'base64').toString('base64') === chunk)
}

function parseState(value: unknown): RelayState {
  if (!record(value) || value.version !== 1 || !validRevision(value.sequence)) {
    throw new Error('Invalid wireless relay state')
  }
  const pairing = value.pairing
  if (pairing === null) return { version: 1, sequence: value.sequence, pairing: null }
  if (!record(pairing) || typeof pairing.device !== 'string' || !devices.includes(pairing.device) ||
      typeof pairing.pairingId !== 'string' || !idPattern.test(pairing.pairingId) ||
      typeof pairing.watchHash !== 'string' || !hashPattern.test(pairing.watchHash) ||
      typeof pairing.connected !== 'boolean' || !validRevision(pairing.appliedRevision) ||
      !validRevision(pairing.rejectedRevision) || pairing.appliedRevision > value.sequence ||
      pairing.rejectedRevision > value.sequence) {
    throw new Error('Invalid wireless relay pairing')
  }
  const design = pairing.design
  let queued: Pairing['design'] = null
  if (design !== null) {
    if (!record(design) || design.revision !== value.sequence || value.sequence === 0 || !validChunks(design.chunks)) {
      throw new Error('Invalid wireless relay design')
    }
    queued = { revision: value.sequence, chunks: design.chunks }
  }
  const latest = queued?.revision ?? 0
  if (pairing.appliedRevision > latest || pairing.rejectedRevision > latest) {
    throw new Error('Invalid wireless relay revision status')
  }
  return {
    version: 1,
    sequence: value.sequence,
    pairing: {
      device: pairing.device,
      pairingId: pairing.pairingId,
      watchHash: pairing.watchHash,
      connected: pairing.connected,
      appliedRevision: pairing.appliedRevision,
      rejectedRevision: pairing.rejectedRevision,
      design: queued,
    },
  }
}

async function loadState(stateFile: string): Promise<RelayState> {
  try {
    return parseState(JSON.parse(await readFile(stateFile, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, sequence: 0, pairing: null }
    }
    throw error
  }
}

async function saveState(stateFile: string, state: RelayState) {
  const temporaryFile = stateFile + '.' + randomUUID() + '.tmp'
  try {
    const file = await open(temporaryFile, 'wx', 0o600)
    try {
      await file.writeFile(JSON.stringify(state) + '\n')
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporaryFile, stateFile)
  } catch (error) {
    await unlink(temporaryFile).catch(() => {})
    throw error
  }
}

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function authorised(request: IncomingMessage, expected: string) {
  const header = request.headers.authorization
  if (!header?.startsWith('Bearer ')) return false
  const token = header.slice(7)
  return tokenPattern.test(token) &&
    timingSafeEqual(Buffer.from(hash(token), 'hex'), Buffer.from(expected, 'hex'))
}

function status(pairing: Pairing | null) {
  return {
    pairingId: pairing?.pairingId ?? null,
    device: pairing?.device ?? null,
    connected: pairing?.connected ?? false,
    latestRevision: pairing?.design?.revision ?? 0,
    appliedRevision: pairing?.appliedRevision ?? 0,
    rejectedRevision: pairing?.rejectedRevision ?? 0,
  }
}

function json(response: ServerResponse, statusCode: number, data: object) {
  const encoded = JSON.stringify(data)
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(encoded),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(encoded)
}

async function requestJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    throw new RequestError(415, 'Send application/json')
  }
  const body = []
  let size = 0
  for await (const raw of request.iterator({ destroyOnReturn: false })) {
    const part: Buffer = raw
    size += part.length
    if (size > requestLimit) throw new RequestError(413, 'Wireless design request is too large')
    body.push(part)
  }
  let value: unknown
  try {
    value = JSON.parse(Buffer.concat(body).toString('utf8'))
  } catch {
    throw new RequestError(400, 'Invalid JSON')
  }
  if (!record(value)) throw new RequestError(400, 'Expected a JSON object')
  return value
}

function queryNumber(query: URLSearchParams, name: string) {
  const text = query.get(name) ?? '0'
  const number = Number(text)
  if (!/^\d{1,10}$/.test(text) || !validRevision(number)) {
    throw new RequestError(400, 'Invalid wireless revision or chunk index')
  }
  return number
}

async function listen(server: Server, port: number, host: string) {
  await new Promise<void>((settled, rejected) => {
    server.once('error', rejected)
    server.listen(port, host, () => {
      server.off('error', rejected)
      settled()
    })
  })
}

function addressPort(server: Server) {
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Wireless server is not listening')
  return address.port
}

async function close(server: Server) {
  await new Promise<void>((settled) => server.close(() => settled()))
}

export async function startWirelessRelay(options: RelayOptions) {
  if (!tokenPattern.test(options.adminToken)) throw new Error('Set a random DEETS_RELAY_ADMIN_TOKEN')
  const adminHash = hash(options.adminToken)
  const stateFile = resolve(options.stateFile)
  await mkdir(dirname(stateFile), { recursive: true, mode: 0o700 })
  let state = await loadState(stateFile)
  let queue: Promise<unknown> = Promise.resolve()

  function transact<T>(operation: () => Promise<T> | T): Promise<T> {
    const next = queue.then(operation)
    queue = next.catch(() => {})
    return next
  }

  async function commit(nextState: RelayState) {
    await saveState(stateFile, nextState)
    state = nextState
  }

  async function adminRequest(request: IncomingMessage) {
    if (!authorised(request, adminHash)) throw new RequestError(401, 'Unauthorised')
    const url = new URL(request.url ?? '/', 'http://localhost')
    switch (request.method + ' ' + url.pathname) {
      case 'GET /v1/status':
        return transact(() => status(state.pairing))
      case 'PUT /v1/pair': {
        const { device, watchToken } = await requestJson(request)
        if (typeof device !== 'string' || !devices.includes(device) ||
            typeof watchToken !== 'string' || !tokenPattern.test(watchToken) ||
            hash(watchToken) === adminHash) {
          throw new RequestError(400, 'Invalid watch pairing')
        }
        const watchHash = hash(watchToken)
        return transact(async () => {
          if (state.pairing) {
            if (state.pairing.watchHash !== watchHash || state.pairing.device !== device) {
              throw new RequestError(409, 'Unpair the current watch before installing another')
            }
            return status(state.pairing)
          }
          const pairing = { device, pairingId: randomUUID(), watchHash, connected: false,
            appliedRevision: 0, rejectedRevision: 0, design: null }
          await commit({ ...state, pairing })
          return status(pairing)
        })
      }
      case 'DELETE /v1/pair':
        return transact(async () => {
          if (state.pairing) {
            if (url.searchParams.get('pairingId') !== state.pairing.pairingId) {
              throw new RequestError(409, 'The watch pairing has changed')
            }
            await commit({ ...state, pairing: null })
          }
          return status(null)
        })
      case 'POST /v1/design': {
        const { device, pairingId, chunks } = await requestJson(request)
        if (!validChunks(chunks)) throw new RequestError(413, 'Design exceeds the wireless transfer limits')
        return transact(async () => {
          if (!state.pairing || state.pairing.device !== device || state.pairing.pairingId !== pairingId) {
            throw new RequestError(409, 'The watch pairing has changed')
          }
          if (state.sequence === revisionLimit) throw new RequestError(409, 'Wireless revision limit reached')
          const revision = state.sequence + 1
          const pairing = { ...state.pairing, design: { revision, chunks } }
          await commit({ ...state, sequence: revision, pairing })
          return status(pairing)
        })
      }
      default:
        throw new RequestError(404, 'Not found')
    }
  }

  function watchRequest(request: IncomingMessage) {
    const url = new URL(request.url ?? '/', 'https://localhost')
    if (request.method !== 'GET' || url.pathname !== '/v1/watch') {
      throw new RequestError(404, 'Not found')
    }
    return transact(async () => {
      const pairing = state.pairing
      if (!pairing || !authorised(request, pairing.watchHash)) throw new RequestError(401, 'Unauthorised')
      const applied = queryNumber(url.searchParams, 'applied')
      const rejected = queryNumber(url.searchParams, 'rejected')
      const desired = queryNumber(url.searchParams, 'revision')
      const requestedIndex = queryNumber(url.searchParams, 'index')
      const latest = pairing.design?.revision ?? 0
      if (applied > latest || rejected > latest || (applied !== 0 && applied === rejected)) {
        throw new RequestError(409, 'Unexpected applied or rejected revision')
      }
      const appliedRevision = applied === latest ? applied : pairing.appliedRevision
      const rejectedRevision = appliedRevision === latest && pairing.rejectedRevision === latest
        ? 0
        : rejected === latest && appliedRevision !== latest ? rejected : pairing.rejectedRevision
      if (!pairing.connected || pairing.appliedRevision !== appliedRevision || pairing.rejectedRevision !== rejectedRevision) {
        await commit({ ...state, pairing: { ...pairing, connected: true, appliedRevision, rejectedRevision } })
      }
      if (applied === latest || rejected === latest || !pairing.design) {
        return { revision: latest, count: 0, index: 0, chunk: '' }
      }
      const index = desired === latest ? requestedIndex : 0
      const { chunks } = pairing.design
      if (index >= chunks.length) throw new RequestError(400, 'Invalid wireless chunk index')
      return { revision: latest, count: chunks.length, index, chunk: chunks[index] }
    })
  }

  function serve(action: (request: IncomingMessage) => Promise<object>) {
    return async (request: IncomingMessage, response: ServerResponse) => {
      try {
        json(response, 200, await action(request))
      } catch (error) {
        if (error instanceof RequestError) {
          response.setHeader('Connection', 'close')
          json(response, error.status, { error: error.message })
        } else {
          console.error('Wireless relay request failed', error)
          json(response, 500, { error: 'Wireless relay could not complete the request' })
        }
      }
    }
  }

  const limits = { maxHeaderSize: 8192, requestTimeout: 10_000, headersTimeout: 5_000 }
  const admin = createHttpServer(limits, serve(adminRequest))
  const watch = createHttpsServer({ ...limits, ...options.tls, minVersion: 'TLSv1.2' }, serve(watchRequest))
  await listen(admin, options.adminPort, '127.0.0.1')
  try {
    await listen(watch, options.httpsPort, options.httpsHost)
  } catch (error) {
    await close(admin)
    throw error
  }
  return {
    adminPort: addressPort(admin),
    httpsPort: addressPort(watch),
    close: async () => {
      await Promise.all([close(admin), close(watch)])
      await queue
    },
  }
}

function setting(name: string) {
  const value = process.env[name]
  if (!value) throw new Error('Set ' + name)
  return value
}

function port(name: string, fallback: number) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid ' + name)
  return value
}

async function main() {
  const adminToken = setting('DEETS_RELAY_ADMIN_TOKEN')
  const [cert, key] = await Promise.all([
    readFile(setting('DEETS_RELAY_TLS_CERT')),
    readFile(setting('DEETS_RELAY_TLS_KEY')),
  ])
  const httpsHost = process.env.DEETS_RELAY_HTTPS_HOST ?? '127.0.0.1'
  const relay = await startWirelessRelay({
    adminToken,
    stateFile: setting('DEETS_RELAY_STATE'),
    tls: { cert, key },
    adminPort: port('DEETS_RELAY_ADMIN_PORT', 8787),
    httpsPort: port('DEETS_RELAY_HTTPS_PORT', 8443),
    httpsHost,
  })
  console.log('Wireless relay listening on HTTPS ' + httpsHost + ':' + relay.httpsPort)
  console.log('Editor relay controls listening on http://127.0.0.1:' + relay.adminPort)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
