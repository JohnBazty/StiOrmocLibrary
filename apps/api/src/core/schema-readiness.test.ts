import assert from 'node:assert/strict'
import test from 'node:test'
import { checkSchemaReadiness, isMissingSchemaError } from './schema-readiness.ts'

test('reports missing module tables and columns without exposing SQL errors', async () => {
  const database = { execute: async () => [[
    { TABLE_NAME: 'categories', COLUMN_NAME: 'category_id' },
    { TABLE_NAME: 'categories', COLUMN_NAME: 'category_name' },
  ]] } as never
  const result = await checkSchemaReadiness(database)
  assert.equal(result.ready, false)
  assert.ok(result.missingTables.includes('titles'))
  assert.ok(result.missingColumns.includes('categories.shelf_location'))
})

test('recognizes database errors caused by an unapplied schema migration', () => {
  assert.equal(isMissingSchemaError({ code: '42P01' }), true)
  assert.equal(isMissingSchemaError({ code: '42703' }), true)
  assert.equal(isMissingSchemaError({ code: '23505' }), false)
})

test('enabled payments require cancellation migration before the API is ready',async()=>{
    const result=await checkSchemaReadiness({execute:async()=>[[{TABLE_NAME:'online_payment_attempts',COLUMN_NAME:'payment_id'}]]} as never,{paymentsEnabled:true})
    assert.equal(result.ready,false)
    assert.ok(result.missingColumns.includes('online_payment_attempts.cancel_requested_at'))
    assert.ok(result.missingTables.includes('online_payment_settlements'))
})

const withPhonePushFlag = async (value: string | undefined, run: () => Promise<void>) => {
  const saved = process.env.MOBILE_PUSH_ENABLED
  if (value === undefined) delete process.env.MOBILE_PUSH_ENABLED; else process.env.MOBILE_PUSH_ENABLED = value
  try { await run() } finally { if (saved === undefined) delete process.env.MOBILE_PUSH_ENABLED; else process.env.MOBILE_PUSH_ENABLED = saved }
}

test('phone push tables are not required while MOBILE_PUSH_ENABLED is off, so a code-first deploy stays healthy (D-25)', () => withPhonePushFlag(undefined, async () => {
  const result = await checkSchemaReadiness({ execute: async () => [[]] } as never)
  assert.ok(!result.missingTables.includes('phone_push_devices'))
  assert.ok(!result.missingTables.includes('phone_push_deliveries'))
}))

test('phone push tables and key columns are required once MOBILE_PUSH_ENABLED is true', () => withPhonePushFlag('true', async () => {
  const none = await checkSchemaReadiness({ execute: async () => [[]] } as never)
  assert.ok(none.missingTables.includes('phone_push_devices'))
  assert.ok(none.missingTables.includes('phone_push_deliveries'))
  const partial = await checkSchemaReadiness({ execute: async () => [[{ TABLE_NAME: 'phone_push_devices', COLUMN_NAME: 'device_id' }, { TABLE_NAME: 'phone_push_deliveries', COLUMN_NAME: 'delivery_id' }]] } as never)
  assert.ok(partial.missingColumns.includes('phone_push_devices.fcm_id'))
  assert.ok(partial.missingColumns.includes('phone_push_deliveries.next_attempt_at'))
}))
