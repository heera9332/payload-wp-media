import type { Payload } from 'payload'

import config from '@payload-config'
import { getPayload } from 'payload'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

let payload: Payload

afterAll(async () => {
  await payload.destroy()
})

beforeAll(async () => {
  payload = await getPayload({ config })
})

describe('Plugin dev app integration test', () => {
  test('registers wordpress group field on media collection even when disabled', async () => {
    const mediaConfig = payload.collections.media?.config
    expect(mediaConfig).toBeDefined()
    expect(mediaConfig?.fields.some((f) => 'name' in f && f.name === 'wordpress')).toBe(true)
  })
})
