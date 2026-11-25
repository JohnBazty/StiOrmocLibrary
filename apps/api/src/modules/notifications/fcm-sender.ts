import { createPrivateKey, sign } from 'node:crypto'
import { request } from 'node:https'

/** RESEARCH Open Question 1: plan 10-05's spike may switch this to 'token'. */
export const FCM_TARGET_FIELD: 'fid' | 'token' = 'fid'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const ALLOWED_HOSTS = new Set(['oauth2.googleapis.com', 'fcm.googleapis.com'])
const MAX_RESPONSE_BYTES = 64 * 1024

export type ServiceAccount = { client_email: string; private_key: string }
export type FcmConfiguration = { projectId: string; account: ServiceAccount }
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

/** HTTPS only, and only to Google's OAuth and FCM hosts. No redirects. Errors carry no provider text. */
export const httpsTransport: FcmTransport = (url, { method, headers, body }) => new Promise((resolve, reject) => {
  let target: URL
  try { target = new URL(url) } catch { return reject(new Error('Push service unavailable')) }
  if (target.protocol !== 'https:' || target.port || target.username || !ALLOWED_HOSTS.has(target.hostname)) return reject(new Error('Push service unavailable'))
  const req = request(target, { method, headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) } }, res => {
    const chunks: Buffer[] = []
    let size = 0
    res.on('data', (chunk: Buffer) => { size += chunk.length; if (size <= MAX_RESPONSE_BYTES) chunks.push(chunk) })
    res.on('end', () => resolve({ status: res.statusCode ?? 503, body: Buffer.concat(chunks).toString('utf8') }))
    res.on('error', () => reject(new Error('Push service unavailable')))
  })
  req.setTimeout(4000, () => req.destroy(new Error('Push service timed out')))
  req.on('error', () => reject(new Error('Push service unavailable')))
  req.end(body)
})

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
  return {
    /** Sends one data-only message. `code` is the FCM HTTP status; a failed OAuth exchange reports 503 so it is retried, never retired. */
    async send(id: string, payload: { type: string; count: number }): Promise<{ code: number; reason?: string }> {
      const config = configuration()
      if (!config) return { code: 503 }
      const grant = await transport(TOKEN_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: serviceAccountJwt(config.account, now()) }).toString(),
      })
      let accessToken: unknown
      try { accessToken = (JSON.parse(grant.body) as { access_token?: unknown }).access_token } catch { /* treated as a failed exchange below */ }
      if (grant.status !== 200 || typeof accessToken !== 'string' || !accessToken) return { code: 503 }
      const result = await transport(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ message: { [targetField]: id, data: { type: payload.type, count: String(payload.count) }, android: { priority: 'HIGH', ttl: '21600s' } } }),
      })
      return { code: result.status, reason: fcmReason(result.body) }
    },
  }
}
