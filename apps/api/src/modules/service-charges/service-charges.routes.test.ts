import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'
import request from 'supertest'
import { createServiceChargesRouters } from './service-charges.routes.ts'

function appWithLibrarian() {
  const app = express()
  app.use(express.json())
  app.use((req, res, next) => {
    res.locals.authenticatedUser = { accountId: 2, id: 2, role: 'Librarian' }
    res.locals.authenticationType = 'jwt'
    req.headers.authorization = 'Bearer test-token'
    next()
  })
  const stubService = {
    admin: async () => ({ rows: [{ chargeId: 1, description: 'Legacy binding' }], pagination: { page: 1, limit: 25, total: 1 } }),
    own: async () => ({ rows: [], pagination: { page: 1, limit: 25, total: 0 } }),
    create: async () => { throw new Error('should not be called') },
    recordCash: async () => ({}),
    cancel: async () => ({}),
    reverseReceipt: async () => ({}),
    receipt: async () => ({}),
  } as unknown as Parameters<typeof createServiceChargesRouters>[0]
  const routers = createServiceChargesRouters(stubService)
  app.use('/api/v1/admin/service-charges', routers.admin)
  return app
}

test('POST /api/v1/admin/service-charges returns 410 SERVICE_CHARGES_RETIRED while GET stays readable', async () => {
  const app = appWithLibrarian()
  const postRes = await request(app)
    .post('/api/v1/admin/service-charges')
    .send({ school_id: '2026-0001', description: 'Binding', amount: '50' })
  assert.equal(postRes.status, 410)
  assert.equal(postRes.body.code, 'SERVICE_CHARGES_RETIRED')

  const getRes = await request(app).get('/api/v1/admin/service-charges')
  assert.equal(getRes.status, 200)
  assert.equal(getRes.body.data.length, 1)
})
