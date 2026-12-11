import { lookup as dnsLookup } from 'node:dns/promises'
import { HttpError } from '../../core/http-error.ts'
import { SYSTEM_SHORT_NAME } from '../../config/branding.ts'
import nodemailer from 'nodemailer'

const GMAIL_SMTP_HOST = 'smtp.gmail.com'

async function createGmailTransport(user: string, appPassword: string) {
  let host = GMAIL_SMTP_HOST
  try {
    const resolved = await dnsLookup(GMAIL_SMTP_HOST, { family: 4 })
    if (resolved.address) host = resolved.address
  } catch {
    host = GMAIL_SMTP_HOST
  }
  return nodemailer.createTransport({
    host,
    port: 465,
    secure: true,
    tls: { servername: GMAIL_SMTP_HOST },
    auth: { user, pass: appPassword },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  })
}

const unavailable = () => new HttpError(503, 'EMAIL_SENDER_NOT_CONFIGURED', 'School-email verification is not configured yet. Please contact the library administrator.')

export function requireVerificationSender(address: string) {
  const gmailUser = (process.env.GMAIL_SENDER_EMAIL?.trim() || process.env.GMAIL_USER?.trim() || '').toLowerCase()
  const gmailPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '')
  if (gmailUser || gmailPassword) {
    if (!gmailUser || !gmailPassword || !/^[^\s@]+@gmail\.com$/.test(gmailUser)) throw unavailable()
    if (process.env.NODE_ENV === 'production' && process.env.GMAIL_ALLOW_PRODUCTION !== 'true') throw unavailable()
    return { provider: 'gmail' as const, user: gmailUser, appPassword: gmailPassword }
  }
  const resendKey = process.env.RESEND_API_KEY?.trim()
  const resendFrom = process.env.RESEND_FROM_EMAIL?.trim()
  if (resendKey || resendFrom) {
    if (!resendKey || !resendFrom) throw unavailable()
    if (resendFrom.toLowerCase() === 'onboarding@resend.dev') {
      const testRecipient = process.env.RESEND_TEST_RECIPIENT?.trim().toLowerCase()
      if (process.env.NODE_ENV === 'production') throw unavailable()
      if (!testRecipient || address.trim().toLowerCase() !== testRecipient) {
        throw new HttpError(422, 'EMAIL_TEST_RECIPIENT_ONLY', 'This local email test can send only to the configured test recipient.')
      }
    }
    return { provider: 'resend' as const, key: resendKey, from: resendFrom }
  }
  const tenant = process.env.MS_GRAPH_TENANT_ID?.trim()
  const client = process.env.MS_GRAPH_CLIENT_ID?.trim()
  const secret = process.env.MS_GRAPH_CLIENT_SECRET?.trim()
  const sender = process.env.MS_GRAPH_SENDER_EMAIL?.trim()
  if (!tenant || !client || !secret || !sender) throw unavailable()
  return { provider: 'graph' as const, tenant, client, secret, sender }
}

/** Send from configured Gmail, Resend, or an institution-approved Microsoft 365 mailbox. */
export async function sendSchoolVerificationCode(address: string, code: string) {
  return sendSchoolCode(address, code, 'registration')
}

export async function sendSchoolPasswordResetCode(address: string, code: string) {
  return sendSchoolCode(address, code, 'recovery')
}

/** Provider acceptance is not proof that a message reached the recipient's inbox. */
export async function sendSchoolActivationConfirmation(address: string, send = sendSchoolEmail) {
  try {
    await send(address, `${SYSTEM_SHORT_NAME} account activated`,
      `Your ${SYSTEM_SHORT_NAME} account has been activated. You can sign in using your School ID and the password you created. This message is informational; no additional email verification is required. If you did not activate this account, contact the campus library.`)
    return {status:'accepted' as const,message:'Your account is active. The email provider accepted the confirmation message; inbox delivery is not confirmed.',retryable:false}
  } catch (error) {
    const status = error instanceof HttpError && error.code==='EMAIL_SENDER_NOT_CONFIGURED' ? 'not_configured' as const : 'failed' as const
    return {status,message:'Your account is active, but the confirmation email could not be sent. Sign in to retry or contact the library.',retryable:true}
  }
}

async function sendSchoolCode(address: string, code: string, purpose: 'registration' | 'recovery') {
  const subject = `${SYSTEM_SHORT_NAME} ${purpose === 'recovery' ? 'password reset' : 'verification'} code`
  const content = purpose === 'recovery'
    ? `Your ${SYSTEM_SHORT_NAME} password reset code is ${code}. It expires in 10 minutes. If you did not request a password reset, ignore this message. Your password has not changed. Never share this code.`
    : `Your ${SYSTEM_SHORT_NAME} verification code is ${code}. It expires in 10 minutes. If you did not request an account, ignore this message.`
  return sendSchoolEmail(address, subject, content)
}

export type SchoolEmailAttachment = {
  filename: string
  content: Buffer
  contentType: string
}

export function isSchoolEmailConfigured(): boolean {
  try {
    const gmailUser = (process.env.GMAIL_SENDER_EMAIL?.trim() || process.env.GMAIL_USER?.trim() || '').toLowerCase()
    const gmailPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '')
    if (gmailUser || gmailPassword) {
      if (!gmailUser || !gmailPassword || !/^[^\s@]+@gmail\.com$/.test(gmailUser)) return false
      if (process.env.NODE_ENV === 'production' && process.env.GMAIL_ALLOW_PRODUCTION !== 'true') return false
      return true
    }
    const resendKey = process.env.RESEND_API_KEY?.trim()
    const resendFrom = process.env.RESEND_FROM_EMAIL?.trim()
    if (resendKey || resendFrom) {
      if (!resendKey || !resendFrom) return false
      if (resendFrom.toLowerCase() === 'onboarding@resend.dev' && process.env.NODE_ENV === 'production') return false
      return true
    }
    const tenant = process.env.MS_GRAPH_TENANT_ID?.trim()
    const client = process.env.MS_GRAPH_CLIENT_ID?.trim()
    const secret = process.env.MS_GRAPH_CLIENT_SECRET?.trim()
    const sender = process.env.MS_GRAPH_SENDER_EMAIL?.trim()
    return Boolean(tenant && client && secret && sender)
  } catch {
    return false
  }
}

/** Send an official payment/refund receipt email with optional PDF attachment. Never throws so in-app proof delivery always succeeds. */
export async function sendSchoolReceiptEmail(
  address: string,
  subject: string,
  content: string,
  attachments: SchoolEmailAttachment[] = [],
): Promise<{ sent: boolean; errorCode: string | null }> {
  let sender: ReturnType<typeof requireVerificationSender>
  try {
    sender = requireVerificationSender(address)
  } catch (error) {
    const code = error instanceof HttpError ? error.code : 'EMAIL_SENDER_NOT_CONFIGURED'
    return { sent: false, errorCode: code }
  }

  if (sender.provider === 'gmail') {
    try {
      const transport = await createGmailTransport(sender.user, sender.appPassword)
      await transport.sendMail({
        from: sender.user,
        to: address,
        subject,
        text: content,
        attachments: attachments.map((item) => ({
          filename: item.filename,
          content: item.content,
          contentType: item.contentType,
        })),
      })
      return { sent: true, errorCode: null }
    } catch {
      return { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
    }
  }

  if (sender.provider === 'resend') {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sender.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: sender.from,
          to: [address],
          subject,
          text: content,
          ...(attachments.length
            ? { attachments: attachments.map((item) => ({ filename: item.filename, content: item.content.toString('base64') })) }
            : {}),
        }),
        signal: AbortSignal.timeout(10000),
      })
      return response.ok ? { sent: true, errorCode: null } : { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
    } catch {
      return { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
    }
  }

  try {
    const credentials = new URLSearchParams({
      client_id: sender.client,
      client_secret: sender.secret,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    })
    const tokenResponse = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(sender.tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: credentials,
      signal: AbortSignal.timeout(10000),
    })
    if (!tokenResponse.ok) return { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
    const token = (await tokenResponse.json()) as { access_token?: string }
    if (!token?.access_token) return { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
    const sendResponse = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender.sender)}/sendMail`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          subject,
          body: { contentType: 'Text', content },
          toRecipients: [{ emailAddress: { address } }],
          ...(attachments.length
            ? {
                attachments: attachments.map((item) => ({
                  '@odata.type': '#microsoft.graph.fileAttachment',
                  name: item.filename,
                  contentType: item.contentType,
                  contentBytes: item.content.toString('base64'),
                })),
              }
            : {}),
        },
      }),
      signal: AbortSignal.timeout(10000),
    })
    return sendResponse.ok ? { sent: true, errorCode: null } : { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
  } catch {
    return { sent: false, errorCode: 'EMAIL_DELIVERY_UNAVAILABLE' }
  }
}

/** Reuse the configured server-side sender for transactional library notices. */
export async function sendSchoolEmail(address: string, subject: string, content: string) {
  const sender = requireVerificationSender(address)
  if (sender.provider === 'gmail') {
    try {
      const transport = await createGmailTransport(sender.user, sender.appPassword)
      await transport.sendMail({
        from: sender.user,
        to: address,
        subject,
        text: content,
      })
    } catch {
      throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
    }
    return
  }
  if (sender.provider === 'resend') {
    let response: Response
    try {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sender.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: sender.from, to: [address], subject, text: content }),
        signal: AbortSignal.timeout(10000),
      })
    } catch {
      throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
    }
    if (!response.ok) throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
    return
  }
  const credentials = new URLSearchParams({
    client_id: sender.client, client_secret: sender.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials',
  })
  let tokenResponse: Response
  let token: { access_token?: string }
  try {
    tokenResponse = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(sender.tenant)}/oauth2/v2.0/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: credentials,
      signal: AbortSignal.timeout(10000),
    })
    if (!tokenResponse.ok) throw new Error('token_status')
    token = await tokenResponse.json() as { access_token?: string }
  } catch {
    throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
  }
  if (!token?.access_token) throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
  let sendResponse: Response
  try {
    sendResponse = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender.sender)}/sendMail`, {
      method: 'POST', headers: { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: {
        subject,
        body: { contentType: 'Text', content },
        toRecipients: [{ emailAddress: { address } }],
      } }), signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
  }
  if (!sendResponse.ok) throw new HttpError(503, 'EMAIL_DELIVERY_UNAVAILABLE', 'Verification email is unavailable. Please try again later.')
}
