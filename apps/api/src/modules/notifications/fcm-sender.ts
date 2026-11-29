import { createPrivateKey, sign } from 'node:crypto'
import { request } from 'node:https'

/** The spike (plan 10-05, 2026-11-28) delivered to a killed, locked phone through the installation id, so this stays 'fid'. */
export const FCM_TARGET_FIELD: 'fid' | 'token' = 'fid'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const ALLOWED_HOSTS = new Set(['oauth2.googleapis.com', 'fcm.googleapis.com'])
const MAX_RESPONSE_BYTES = 16 * 1024
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000
const DEFAULT_TOKEN_SECONDS = 3600

export type ServiceAccount = { client_email: string; private_key: string }
export type FcmConfiguration = { projectId: string; account: ServiceAccount }
/** The token exchange threw: the same for every phone in a run, so deliver() stops sending. The message never carries the cause. */
export class FcmTokenError extends Error {}
export type FcmTransport = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; body: string }>

/** Reads the project id and the downloaded service-account key (one JSON string) from env. Never logs either. */
export function fcmConfiguration(env: NodeJS.ProcessEnv = process.env): FcmConfiguration | null {
  const projectId = env.FCM_PROJECT_ID?.trim()
  if (!projectId || !env.FCM_SERVICE_ACCOUNT_JSON) return null
  try {
    const parsed = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON) as Partial<ServiceAccount>
    if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string' || !parsed.client_email || !parsed.private_key) return null
    return { projectId, account: { client_email: parsed.client_email, private_key: parsed.private_key } }
  } catch { return null }
}

/** RS256 assertion Google exchanges for an access token. */
export function serviceAccountJwt(account: ServiceAccount, now: Date) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const issuedAt = Math.floor(now.getTime() / 1000)
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + 3600 })}`
  return `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), createPrivateKey(account.private_key)).toString('base64url')}`
}

/** HTTPS only, and only to Google's OAuth and FCM hosts. No redirects. Errors carry no provider text. Idle and total time are both capped. */
export function createHttpsTransport({ requester = request, idleMs = 4000, totalMs = 10_000 }: { requester?: typeof request; idleMs?: number; totalMs?: number } = {}): FcmTransport {
  return (url, { method, headers, body }) => new Promise((resolve, reject) => {
    let target: URL
    try { target = new URL(url) } catch { return reject(new Error('Push service unavailable')) }
    if (target.protocol !== 'https:' || target.port || target.username || !ALLOWED_HOSTS.has(target.hostname)) return reject(new Error('Push service unavailable'))
    const req = requester(target, { method, headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) } }, res => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        // A capped response is never a success: cut the connection and report the generic failure.
        if (size > MAX_RESPONSE_BYTES) { req.destroy(); return fail() }
        chunks.push(chunk)
      })
      res.on('end', () => { if (size <= MAX_RESPONSE_BYTES) done(() => resolve({ status: res.statusCode ?? 503, body: Buffer.concat(chunks).toString('utf8') })) })
      res.on('error', fail)
    })
    // The idle timer alone is reset by every byte, so a server that drips forever needs this total limit too.
    const total = setTimeout(() => req.destroy(new Error('Push service timed out')), totalMs)
    const done = (settle: () => void) => { clearTimeout(total); settle() }
    const fail = () => done(() => reject(new Error('Push service unavailable')))
    req.setTimeout(idleMs, () => req.destroy(new Error('Push service timed out')))
    req.on('error', fail)
    req.end(body)
  })
}
export const httpsTransport = createHttpsTransport()

/** FCM's error JSON carries the machine reason (UNREGISTERED, SENDER_ID_MISMATCH...) in details[].errorCode. The body itself is never kept. */
export function fcmReason(body: string): string | undefined {
  try {
    const details = (JSON.parse(body) as { error?: { details?: Array<{ errorCode?: unknown }> } }).error?.details
    const found = Array.isArray(details) ? details.find(detail => typeof detail?.errorCode === 'string') : undefined
    return found ? String(found.errorCode) : undefined
  } catch { return undefined }
}

type SenderOptions = { transport?: FcmTransport; configuration?: () => FcmConfiguration | null; now?: () => Date; targetField?: 'fid' | 'token' }

export function createFcmSender({ transport = httpsTransport, configuration = fcmConfiguration, now = () => new Date(), targetField = FCM_TARGET_FIELD }: SenderOptions = {}) {
  // The access token lives only in this closure. A warm serverless instance reuses it across runs (one OAuth call per hour).
  let cached: { token: string; expiresAt: number } | null = null
  let inFlight: Promise<string | null> | null = null

  /** Resolves to the access token, or null when Google refused the exchange (reported as 503: retried, never retired). */
  async function accessToken(config: FcmConfiguration): Promise<string | null> {
    if (cached && now().getTime() < cached.expiresAt - TOKEN_REFRESH_MARGIN_MS) return cached.token
    inFlight ??= (async () => {
      try {
        const grant = await transport(TOKEN_URL, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceAccountJwt(config.account, now()) }).toString(),
        })
        let parsed: { access_token?: unknown; expires_in?: unknown } = {}
        try { parsed = JSON.parse(grant.body) as typeof parsed } catch { /* treated as a failed exchange below */ }
        if (grant.status !== 200 || typeof parsed.access_token !== 'string' || !parsed.access_token) return null
        const lifetime = Number(parsed.expires_in)
        cached = { token: parsed.access_token, expiresAt: now().getTime() + (lifetime > 0 ? lifetime : DEFAULT_TOKEN_SECONDS) * 1000 }
        return cached.token
      } catch { throw new FcmTokenError('FCM token request failed') } // never the cause: it could name the key or the account
    })().finally(() => { inFlight = null })
    return inFlight
  }

  async function post(config: FcmConfiguration, token: string, id: string, payload: { type: string; count: number }) {
    try {
      return await transport(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: { [targetField]: id, data: { type: payload.type, count: String(payload.count) }, android: { priority: 'HIGH', ttl: '21600s' } } }),
      })
    } catch { throw new Error('FCM send failed') }
  }

  return {
    /** Sends one data-only message. `code` is the FCM HTTP status and `reason` FCM's own error code, when it gave one. `tokenFailed` means Google refused the access token (a bad key), so more sends this run would fail the same way. */
    async send(id: string, payload: { type: string; count: number }): Promise<{ code: number; reason?: string; tokenFailed?: true }> {
      const config = configuration()
      if (!config) return { code: 503 }
      let token = await accessToken(config)
      if (!token) return { code: 503, tokenFailed: true }
      let result = await post(config, token, id, payload)
      if (result.status === 401) {
        // The token was revoked or expired early: get a fresh one and try exactly once more.
        cached = null
        token = await accessToken(config)
        if (!token) return { code: 503, tokenFailed: true }
        result = await post(config, token, id, payload)
      }
      return { code: result.status, reason: fcmReason(result.body) }
    },
  }
}

/** The one sender production shares, so a warm instance reuses its access token across job runs. */
export const fcmSend = createFcmSender()
