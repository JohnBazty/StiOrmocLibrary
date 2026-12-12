// Manual spike sender for plan 10-05: sends one real data-only FCM message and prints only the status.
// The key is read from a file outside any repo; the push id from a file so it never goes in chat. No database.
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { createFcmSender, FCM_TARGET_FIELD, type FcmConfiguration } from '../src/modules/notifications/fcm-sender.ts'
import { PHONE_PUSH_CODES } from '../src/modules/notifications/phone-push.rules.ts'

const USAGE = 'Usage: FCM_PROJECT_ID=... FCM_SERVICE_ACCOUNT_FILE=<path> node apps/api/scripts/send-test-phone-push.ts --id-file <path> [--type code] [--count n] [--field fid|token]'
// Fixed text only: an error from readFileSync or JSON.parse can name the path or echo file content.
const fail = (message: string): never => { console.error(message); process.exit(1) }

const { values } = parseArgs({ options: { 'id-file': { type: 'string' }, type: { type: 'string', default: 'reservation_ready' }, count: { type: 'string', default: '1' }, field: { type: 'string', default: FCM_TARGET_FIELD } }, strict: false })
const projectId = process.env.FCM_PROJECT_ID?.trim()
const keyFile = process.env.FCM_SERVICE_ACCOUNT_FILE
const idFile = values['id-file']
const type = String(values.type)
const count = Number(values.count)
const field = values.field
if (!projectId || !keyFile || typeof idFile !== 'string') fail(USAGE)
if (!(PHONE_PUSH_CODES as readonly string[]).includes(type) || !Number.isInteger(count) || count < 1 || count > 999 || (field !== 'fid' && field !== 'token')) fail(USAGE)

let account: FcmConfiguration['account'] | undefined
let id = ''
try {
  const key = JSON.parse(readFileSync(String(keyFile), 'utf8')) as Partial<FcmConfiguration['account']>
  if (typeof key.client_email === 'string' && typeof key.private_key === 'string' && key.client_email && key.private_key) account = { client_email: key.client_email, private_key: key.private_key }
  id = readFileSync(String(idFile), 'utf8').trim()
} catch { /* reported below without detail */ }
if (!account || !id) fail('Could not read a service-account key and a push id from the given files.')

try {
  const sender = createFcmSender({ configuration: () => ({ projectId: String(projectId), account: account as FcmConfiguration['account'] }), targetField: field as 'fid' | 'token' })
  const { code, reason } = await sender.send(id, { type, count })
  console.log(`FCM status ${code} ${reason ?? (code >= 200 && code < 300 ? 'ok' : 'error')}`)
  process.exitCode = code >= 200 && code < 300 ? 0 : 1
} catch (error) {
  console.error(error instanceof Error ? error.message : 'FCM send failed') // the sender's own messages are generic
  process.exitCode = 1
}
