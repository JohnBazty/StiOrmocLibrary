import { HttpError } from '../../core/http-error.ts'
import { classifySubject } from './ddc-subject-rules.ts'

export interface AiDeweySuggestion {
  code: string
  subject: string
  reason: string
  source: 'ai' | 'local_fallback'
  model: string | null
}

const DDC_CODE_PATTERN = /^\d{3}(?:\.\d{1,4})?$/
const FALLBACK_GEMINI_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
]

function geminiEndpoint(model: string) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
}

function cleanField(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : ''
}

function fallbackSuggestion(title: string, abstract: string, reason: string): AiDeweySuggestion {
  const local = classifySubject(title, abstract)
  const code = local.code && DDC_CODE_PATTERN.test(local.code) ? local.code : '000'
  const subject = ('matches' in local && local.matches?.[0]?.subject) || 'General works'
  return {
    code,
    subject,
    reason,
    source: 'local_fallback',
    model: null,
  }
}

export async function suggestDeweyWithAi(
  body: unknown,
  options: {
    apiKey?: string
    model?: string
    fetchImpl?: typeof fetch
  } = {},
): Promise<AiDeweySuggestion> {
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const title = cleanField(input.title, 255)
  const author = cleanField(input.author, 255)
  const categoryName = cleanField(input.categoryName, 100)
  const abstract = cleanField(input.abstract, 2000)
  const isbn = cleanField(input.isbn, 32)

  if (!title) {
    throw new HttpError(422, 'DEWEY_AI_TITLE_REQUIRED', 'Enter a book title first before generating an AI Dewey classification.')
  }

  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim()
  if (!apiKey) {
    return fallbackSuggestion(
      title,
      abstract,
      'AI key is not configured on the server; used built-in subject rules instead.',
    )
  }

  const configuredModel = (options.model ?? process.env.GEMINI_DDC_MODEL ?? '').trim()
  const modelsToTry = configuredModel
    ? [configuredModel, ...FALLBACK_GEMINI_MODELS.filter((m) => m !== configuredModel)]
    : FALLBACK_GEMINI_MODELS
  const fetchImpl = options.fetchImpl ?? fetch

  const prompt = [
    'You are a professional academic librarian assigning a Dewey Decimal Classification (DDC) number.',
    'Return ONLY a JSON object with keys: "code", "subject", and "reason".',
    '- "code": a valid 3-digit DDC number with optional decimal up to 4 digits (e.g., "005.133", "658.4", "823").',
    '- "subject": concise standard DDC subject heading (max 80 chars).',
    '- "reason": one short plain-language sentence explaining why this DDC fits the book (max 160 chars).',
    '',
    `Title: ${title}`,
    author ? `Author: ${author}` : null,
    categoryName ? `Library Category: ${categoryName}` : null,
    isbn ? `ISBN: ${isbn}` : null,
    abstract ? `Abstract: ${abstract}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  let lastStatus: number | null = null
  for (const model of modelsToTry) {
    try {
      const endpoint = geminiEndpoint(model)
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(10_000),
      })

      if (!response.ok) {
        lastStatus = response.status
        if ([404, 429, 500, 503].includes(response.status)) continue
        return fallbackSuggestion(title, abstract, `AI lookup returned HTTP ${response.status}; used built-in subject rules.`)
      }

      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
      }
      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? ''
      const parsed = JSON.parse(rawText) as { code?: unknown; subject?: unknown; reason?: unknown }
      const code = cleanField(parsed.code, 16)
      if (!DDC_CODE_PATTERN.test(code)) {
        return fallbackSuggestion(title, abstract, 'AI returned an invalid Dewey format; used built-in subject rules.')
      }

      return {
        code,
        subject: cleanField(parsed.subject, 120) || 'AI-suggested classification',
        reason: cleanField(parsed.reason, 220) || 'Suggested by Gemini AI based on the book title and details.',
        source: 'ai',
        model,
      }
    } catch {
      continue
    }
  }
  return fallbackSuggestion(
    title,
    abstract,
    lastStatus
      ? `AI lookup returned HTTP ${lastStatus}; used built-in subject rules.`
      : 'AI lookup could not be reached; used built-in subject rules.',
  )
}
