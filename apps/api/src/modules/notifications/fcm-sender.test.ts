import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createFcmSender, createHttpsTransport, FcmTokenError, fcmReason, serviceAccountJwt, type FcmTransport } from './fcm-sender.ts'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FID = 'fidtest_0001_abcdefgh'
const EMAIL = 'push-test@test-project.iam.gserviceaccount.com'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
const configuration = () => ({ projectId: 'test-project', account: { client_email: EMAIL, private_key: privateKey } })
const PAYLOAD = { type: 'announcement', count: 1 }

type Call = { url: string; body: string }
/** Token requests are answered by `tokenReply`; each message:send takes the next status from `sendStatuses` (last one repeats). */
function harness({ sendStatuses = [200], tokenReply = () => ({ status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) }) } = {}) {
  const calls: Call[] = []
  let clock = new Date('2026-11-25T01:00:00Z')
  let sends = 0
  const transport: FcmTransport = async (url, init) => {
    calls.push({ url, body: init.body })
    await new Promise(resolve => setImmediate(resolve))
    if (url === TOKEN_URL) return tokenReply()
    return { status: sendStatuses[Math.min(sends++, sendStatuses.length - 1)], body: '{}' }
  }
  const sender = createFcmSender({ transport, configuration, now: () => clock })
  return {
    calls, sender,
    tokenRequests: () => calls.filter(call => call.url === TOKEN_URL).length,
    sendRequests: () => calls.filter(call => call.url !== TOKEN_URL).length,
    advance: (minutes: number) => { clock = new Date(clock.getTime() + minutes * 60_000) },
  }
}

test('two sends within the token lifetime make one token request; a send 56 minutes later makes a new one', async () => {
  const h = harness()
  await h.sender.send(FID, PAYLOAD)
  h.advance(54)
  await h.sender.send(FID, PAYLOAD)
  assert.equal(h.tokenRequests(), 1)
  h.advance(2)
  await h.sender.send(FID, PAYLOAD)
  assert.equal(h.tokenRequests(), 2, 'refreshed 5 minutes before expiry')
  assert.equal(h.sendRequests(), 3)
})

test('two concurrent first sends share one in-flight token request', async () => {
  const h = harness()
  await Promise.all([h.sender.send(FID, PAYLOAD), h.sender.send(FID, PAYLOAD)])
  assert.equal(h.tokenRequests(), 1)
  assert.equal(h.sendRequests(), 2)
})

test('a failed token request is not cached: it reports 503 and the next send asks again', async () => {
  let failing = true
  const h = harness({ tokenReply: () => failing ? { status: 400, body: '{"error":"invalid_grant"}' } : { status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) } })
  assert.deepEqual(await h.sender.send(FID, PAYLOAD), { code: 503, tokenFailed: true })
  assert.equal(h.sendRequests(), 0)
  failing = false
  assert.equal((await h.sender.send(FID, PAYLOAD)).code, 200)
  assert.equal(h.tokenRequests(), 2)
})

test('a 401 drops the cached token and retries once; a second 401 is returned without a third attempt', async () => {
  const recovers = harness({ sendStatuses: [401, 200] })
  assert.equal((await recovers.sender.send(FID, PAYLOAD)).code, 200)
  assert.equal(recovers.tokenRequests(), 2)
  assert.equal(recovers.sendRequests(), 2)

  const stays = harness({ sendStatuses: [401] })
  assert.equal((await stays.sender.send(FID, PAYLOAD)).code, 401)
  assert.equal(stays.sendRequests(), 2)
  assert.equal(stays.tokenRequests(), 2)
})

test('the assertion verifies with the public key, expires after 3600 seconds and asks for the messaging scope', () => {
  const now = new Date('2026-11-25T01:00:00Z')
  const [header, payload, signature] = serviceAccountJwt({ client_email: EMAIL, private_key: privateKey }, now).split('.')
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, signature, 'base64url'))
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as { exp: number; iat: number; scope: string }
  assert.equal(claims.exp - claims.iat, 3600)
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging')
})

test('the send body is data only with high priority and a 6 hour ttl, and honours the configured target field', async () => {
  for (const field of ['fid', 'token'] as const) {
    const calls: Call[] = []
    const transport: FcmTransport = async (url, init) => { calls.push({ url, body: init.body }); return url === TOKEN_URL ? { status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) } : { status: 200, body: '{}' } }
    await createFcmSender({ transport, configuration, targetField: field }).send(FID, { type: 'due_soon', count: 3 })
    assert.deepEqual(JSON.parse(calls[1].body), { message: { [field]: FID, data: { type: 'due_soon', count: '3' }, android: { priority: 'HIGH', ttl: '21600s' } } })
  }
})

test('fcmReason reads the first FCM errorCode and ignores everything else', () => {
  const error = (details: unknown) => JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', details } })
  assert.equal(fcmReason(error([{ '@type': 'x', errorCode: 'UNREGISTERED' }])), 'UNREGISTERED')
  assert.equal(fcmReason(error([{ '@type': 'x' }, { errorCode: 'SENDER_ID_MISMATCH' }])), 'SENDER_ID_MISMATCH')
  for (const body of [error([]), error(undefined), error([{ errorCode: 42 }]), '{}', '', 'not json', '[]', 'null']) assert.equal(fcmReason(body), undefined, body)
})

test('thrown errors and returned values never carry the id, the access token, the key or the account email', async () => {
  const leaky: FcmTransport = async (url) => {
    if (url === TOKEN_URL) return { status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) }
    throw new Error(`socket reset sending ${FID} with test-access ${privateKey} ${EMAIL}`)
  }
  const sender = createFcmSender({ transport: leaky, configuration })
  const failure = await sender.send(FID, PAYLOAD).then(() => null, (error: unknown) => error)
  assert.ok(failure instanceof Error)
  assert.equal(failure.message, 'FCM send failed')

  const brokenToken = await createFcmSender({ transport: leaky, configuration: () => ({ projectId: 'p', account: { client_email: EMAIL, private_key: 'not a key' } }) })
    .send(FID, PAYLOAD).then(() => null, (error: unknown) => error)
  assert.ok(brokenToken instanceof Error)
  assert.equal(brokenToken.message, 'FCM token request failed')

  const ok = await harness().sender.send(FID, PAYLOAD)
  for (const text of [failure.message, brokenToken.message, JSON.stringify(ok)]) {
    for (const secret of [FID, 'test-access', 'PRIVATE KEY', EMAIL]) assert.ok(!text.includes(secret), `${secret} leaked`)
  }
})

test('a 401 whose token refresh also fails is reported as a token failure, and a throwing token request is an FcmTokenError', async () => {
  let tokens = 0
  const transport: FcmTransport = async (url) => url === TOKEN_URL ? (tokens++ === 0 ? { status: 200, body: JSON.stringify({ access_token: 'test-access', expires_in: 3600 }) } : { status: 400, body: '{}' }) : { status: 401, body: '{}' }
  assert.deepEqual(await createFcmSender({ transport, configuration }).send(FID, PAYLOAD), { code: 503, tokenFailed: true })
  const thrown = await createFcmSender({ transport: async () => { throw new Error('reset') }, configuration }).send(FID, PAYLOAD).then(() => null, (error: unknown) => error)
  assert.ok(thrown instanceof FcmTokenError)
})

test('a response past the 16 KB cap is not a success: the request is destroyed and the call rejects with the generic error', async () => {
  const made: { destroyed: boolean }[] = []
  const requester = ((_target: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), {
      destroyed: false, setTimeout: () => req,
      destroy() { req.destroyed = true; return req },
      end() { const res = new EventEmitter(); callback(res); res.emit('data', Buffer.alloc(20 * 1024)); res.emit('end') },
    })
    made.push(req)
    return req
  }) as never
  const transport = createHttpsTransport({ requester })
  await assert.rejects(transport('https://fcm.googleapis.com/v1/x', { method: 'POST', headers: {}, body: '{}' }), /^Error: Push service unavailable$/)
  assert.equal(made[0].destroyed, true)
})

test('a server that drips bytes forever is cut off by the total-time limit, not only the idle one', async () => {
  const made: { destroyed: boolean }[] = []
  const requester = ((_target: URL, _options: unknown, callback: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), {
      destroyed: false, setTimeout: () => req, // the idle timer never fires: bytes keep arriving
      destroy(error?: Error) { req.destroyed = true; if (error) queueMicrotask(() => req.emit('error', error)); return req },
      end() { const res = new EventEmitter(); callback(res); const drip = setInterval(() => res.emit('data', Buffer.from('x')), 2); req.once('error', () => clearInterval(drip)) },
    })
    made.push(req)
    return req
  }) as never
  const transport = createHttpsTransport({ requester, totalMs: 40 })
  await assert.rejects(transport('https://fcm.googleapis.com/v1/x', { method: 'POST', headers: {}, body: '{}' }), /^Error: Push service unavailable$/)
  assert.equal(made[0].destroyed, true)
})
