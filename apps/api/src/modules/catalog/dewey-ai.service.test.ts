import assert from 'node:assert/strict'
import test from 'node:test'
import { suggestDeweyWithAi } from './dewey-ai.service.ts'

test('suggestDeweyWithAi returns validated Gemini DDC suggestion', async () => {
  const mockFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    code: '005.1',
                    subject: 'Software engineering & programming',
                    reason: 'Clean Code focuses on software craftsmanship and maintainable programming.',
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )

  const result = await suggestDeweyWithAi(
    { title: 'Clean Code', author: 'Robert C. Martin', categoryName: 'Computer Science' },
    { apiKey: 'test-key-not-real', fetchImpl: mockFetch },
  )
  assert.equal(result.source, 'ai')
  assert.equal(result.code, '005.1')
  assert.match(result.subject, /Software/i)
})

test('suggestDeweyWithAi falls back cleanly when API key is missing or response is invalid', async () => {
  const noKey = await suggestDeweyWithAi(
    { title: 'Introduction to Programming in Python' },
    { apiKey: '' },
  )
  assert.equal(noKey.source, 'local_fallback')
  assert.match(noKey.code, /^\d{3}(?:\.\d+)?$/)

  const badCodeFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ code: 'INVALID', subject: 'x', reason: 'y' }) }] } }],
      }),
      { status: 200 },
    )
  const fallback = await suggestDeweyWithAi(
    { title: 'Introduction to Programming in Python' },
    { apiKey: 'test-key-not-real', fetchImpl: badCodeFetch },
  )
  assert.equal(fallback.source, 'local_fallback')
  assert.match(fallback.code, /^\d{3}(?:\.\d+)?$/)
})
