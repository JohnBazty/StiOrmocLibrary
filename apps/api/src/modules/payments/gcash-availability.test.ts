import assert from 'node:assert/strict'
import test from 'node:test'
import { createCanvas } from '@napi-rs/canvas'
import { PGlite } from '@electric-sql/pglite'
import { toPgPlaceholders } from '../../config/sql.js'
import { createGcashAvailability } from './gcash-availability.ts'
import type { ProofStorage } from '../printing/payment-proof.storage.ts'

function tinyPng(): Express.Multer.File {
  const canvas = createCanvas(4, 4)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#0b5ea2'
  ctx.fillRect(0, 0, 4, 4)
  const buffer = canvas.toBuffer('image/png')
  return { originalname: 'qr.png', mimetype: 'image/png', buffer, size: buffer.length } as Express.Multer.File
}

function pglitePool(pg: PGlite) {
  const exec = async (sql: string, args: unknown[] = []) => {
    const res = await pg.query(toPgPlaceholders(sql), args)
    return [res.rows]
  }
  const conn = {
    execute: exec,
    async beginTransaction() { await pg.exec('BEGIN') },
    async commit() { await pg.exec('COMMIT') },
    async rollback() { await pg.exec('ROLLBACK') },
    release() {},
  }
  return { execute: exec, async getConnection() { return conn } } as never
}

test('GCash disabled fails closed for new checkout and does not change stored payments', async () => {
  const calls: string[] = []
  const execute = async (sql: string) => { calls.push(sql); return [[{ enabled: false, version: 4 }]] }
  const service = createGcashAvailability({ execute } as never)
  assert.equal((await service.get()).enabled, false)
  await assert.rejects(service.requireAvailable(), { code: 'GCASH_UNAVAILABLE' })
  assert.ok(calls.every(sql => sql.startsWith('SELECT')))
})

test('Librarian updates GCash receiver config and uploads QR image with old-QR cleanup', async () => {
  const pg = new PGlite()
  const files = new Map<string, Buffer>()
  const storage: ProofStorage = {
    async put(key, contents) { files.set(key, contents) },
    async read(key) {
      const data = files.get(key)
      if (!data) throw new Error('missing')
      return data
    },
    async remove(key) { files.delete(key) },
  }
  try {
    await pg.exec(`
      CREATE TABLE users (user_id BIGINT PRIMARY KEY, full_name TEXT, account_status TEXT DEFAULT 'Active');
      CREATE TABLE accounts (account_id BIGINT PRIMARY KEY, user_id BIGINT REFERENCES users(user_id), role TEXT, account_status TEXT DEFAULT 'Active');
      CREATE TABLE gcash_payment_settings (
        singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        version BIGINT NOT NULL DEFAULT 1,
        updated_by_user_id BIGINT REFERENCES users(user_id),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        account_name VARCHAR(120) NOT NULL DEFAULT 'STI College Ormoc Library',
        mobile_number VARCHAR(11),
        qr_storage_key TEXT,
        qr_updated_at TIMESTAMPTZ,
        instructions TEXT
      );
      CREATE TABLE gcash_payment_setting_events (
        event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        enabled BOOLEAN NOT NULL,
        version BIGINT NOT NULL UNIQUE,
        reason TEXT NOT NULL,
        actor_user_id BIGINT NOT NULL REFERENCES users(user_id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      INSERT INTO users VALUES (2, 'Head Librarian', 'Active'), (3, 'Library Staff', 'Active');
      INSERT INTO accounts VALUES (20, 2, 'Librarian', 'Active'), (30, 3, 'Staff', 'Active');
      INSERT INTO gcash_payment_settings(singleton) VALUES (TRUE);
    `)
    const service = createGcashAvailability(pglitePool(pg), storage)

    // Staff cannot update receiver config
    await assert.rejects(
      service.updateConfig({ accountId: 30, role: 'Staff' }, {
        enabled: true, account_name: 'STI Library', mobile_number: '09171234567', instructions: 'Send exact amount', version: 1, reason: 'Update details',
      }),
      { status: 403 },
    )

    // Librarian updates config
    const updated = await service.updateConfig({ accountId: 20, role: 'Librarian' }, {
      enabled: true,
      account_name: 'STI College Ormoc Library',
      mobile_number: '09171234567',
      instructions: 'Send exact amount and upload screenshot.',
      version: 1,
      reason: 'Set official library GCash details',
    })
    assert.equal(updated.version, 2)
    assert.equal(updated.mobile_number, '09171234567')
    assert.equal(updated.has_qr_image, false)

    // No QR yet
    await assert.rejects(service.readQr(), { code: 'GCASH_QR_NOT_CONFIGURED' })

    // Upload QR #1 then QR #2 (QR #1 removed)
    const afterQr1 = await service.uploadQr({ accountId: 20, role: 'Librarian' }, tinyPng())
    assert.equal(afterQr1.has_qr_image, true)
    assert.equal(files.size, 1)
    const qrBytes = await service.readQr()
    assert.ok(qrBytes.length > 0)

    const afterQr2 = await service.uploadQr({ accountId: 20, role: 'Librarian' }, tinyPng())
    assert.equal(afterQr2.has_qr_image, true)
    assert.equal(files.size, 1)
  } finally {
    await pg.close()
  }
})
