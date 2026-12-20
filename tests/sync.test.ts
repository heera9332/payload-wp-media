import type { Payload } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { syncWordPressMediaWithClient } from '../src/sync/import.js'
import { findOrphanedWordPressMedia } from '../src/sync/reconcile.js'
import { WordPressClient } from '../src/wordpress/client.js'
import { createMockMediaItem, jsonResponse, requestUrlString } from './helpers.js'

interface FakeDoc {
  [key: string]: unknown
  filename?: string
  id: string
  wordpress?: {
    [key: string]: unknown
    attachmentId?: number
  }
}

function createFakePayload(initialDocs: FakeDoc[] = [], failAttachmentId?: number) {
  const docs: FakeDoc[] = initialDocs.map((d) => ({ ...d }))
  let seq = 1

  const find = vi.fn(({ limit = 50, page = 1, where }: { limit?: number; page?: number; where?: Record<string, Record<string, unknown>> }) => {
    let filtered = docs

    const attachmentIn = where?.['wordpress.attachmentId']?.in as number[] | undefined
    if (attachmentIn) {
      filtered = filtered.filter(
        (d) => typeof d.wordpress?.attachmentId === 'number' && attachmentIn.includes(d.wordpress.attachmentId),
      )
    }

    const filenameEq = where?.filename?.equals as string | undefined
    if (filenameEq) {
      filtered = filtered.filter((d) => d.filename === filenameEq)
    }

    const start = (page - 1) * limit
    const slice = filtered.slice(start, start + limit)
    return Promise.resolve({
      docs: slice,
      hasNextPage: start + limit < filtered.length,
      totalDocs: filtered.length,
    })
  })

  const create = vi.fn(({ data }: { data: Record<string, unknown> }) => {
    const wp = data.wordpress as { attachmentId?: number } | undefined
    if (failAttachmentId && wp?.attachmentId === failAttachmentId) {
      return Promise.reject(new Error(`Simulated DB write error for ${failAttachmentId}`))
    }
    const created: FakeDoc = {
      ...data,
      id: `doc-${seq++}`,
    }
    docs.push(created)
    return Promise.resolve(created)
  })

  const update = vi.fn(({ id, data }: { data: Record<string, unknown>; id: string }) => {
    const idx = docs.findIndex((d) => d.id === id)
    if (idx === -1) {
      return Promise.reject(new Error(`Not found: ${id}`))
    }
    docs[idx] = { ...docs[idx], ...data }
    return Promise.resolve(docs[idx])
  })

  return {
    docs,
    payload: { create, find, update } as unknown as Payload,
  }
}

const BASE_OPTS = {
  applicationPassword: 'test pass 1234 5678',
  endpoint: 'https://media.example.com',
  logging: { enabled: false },
  retryAttempts: 0,
  username: 'media-bot',
}

describe('WordPress Media Sync & Reconciliation', () => {
  it('paginates across multiple pages and does not create duplicates on repeated sync', async () => {
    const allItems = Array.from({ length: 5 }, (_, idx) =>
      createMockMediaItem({ id: 101 + idx, slug: `photo-${101 + idx}` }),
    )

    const fetchMock = vi.fn((url: Request | string | URL) => {
      const parsed = new URL(requestUrlString(url))
      const page = Number(parsed.searchParams.get('page') ?? 1)
      const perPage = Number(parsed.searchParams.get('per_page') ?? 2)
      const start = (page - 1) * perPage
      const slice = allItems.slice(start, start + perPage)
      return Promise.resolve(
        jsonResponse(slice, {
          headers: {
            'X-WP-Total': String(allItems.length),
            'X-WP-TotalPages': String(Math.ceil(allItems.length / perPage)),
          },
        }),
      )
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const { docs, payload } = createFakePayload()

    // First sync imports all 5 across 3 pages
    const first = await syncWordPressMediaWithClient({
      client,
      collection: 'media',
      options: { perPage: 2 },
      payload,
    })
    expect(first).toMatchObject({
      failed: 0,
      imported: 5,
      skipped: 0,
      total: 5,
      updated: 0,
    })
    expect(docs).toHaveLength(5)

    // Second sync updates all 5 and creates zero duplicates
    const second = await syncWordPressMediaWithClient({
      client,
      collection: 'media',
      options: { perPage: 2 },
      payload,
    })
    expect(second).toMatchObject({
      failed: 0,
      imported: 0,
      skipped: 0,
      total: 5,
      updated: 5,
    })
    expect(docs).toHaveLength(5)

    // Third sync with updateExisting=false skips all 5
    const third = await syncWordPressMediaWithClient({
      client,
      collection: 'media',
      options: { perPage: 2, updateExisting: false },
      payload,
    })
    expect(third.skipped).toBe(5)
    expect(third.imported).toBe(0)
    expect(docs).toHaveLength(5)
  })

  it('isolates failed media items and disambiguates colliding filenames', async () => {
    const items = [
      createMockMediaItem({
        id: 501,
        slug: 'banner-1',
        media_details: { file: '2026/10/banner.jpg' },
      }),
      createMockMediaItem({
        id: 502,
        slug: 'fail',
        media_details: { file: '2026/10/fail.jpg' },
      }),
    ]

    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(items, {
        headers: {
          'X-WP-Total': '2',
          'X-WP-TotalPages': '1',
        },
      }),
    )

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const { docs, payload } = createFakePayload(
      [{ id: 'existing-other', filename: 'banner.jpg', wordpress: { attachmentId: 999 } }],
      502,
    )

    const result = await syncWordPressMediaWithClient({
      client,
      collection: 'media',
      payload,
    })

    expect(result.imported).toBe(1)
    expect(result.failed).toBe(1)
    expect(result.errors[0]?.attachmentId).toBe(502)
    expect(docs.find((d) => d.wordpress?.attachmentId === 501)?.filename).toBe('banner-501.jpg')
  })

  it('handles large libraries (120 items) cleanly across pages', async () => {
    const items = Array.from({ length: 120 }, (_, i) =>
      createMockMediaItem({ id: 1000 + i, slug: `asset-${i}` }),
    )

    const fetchMock = vi.fn((url: Request | string | URL) => {
      const parsed = new URL(requestUrlString(url))
      const page = Number(parsed.searchParams.get('page') ?? 1)
      const perPage = Number(parsed.searchParams.get('per_page') ?? 50)
      const start = (page - 1) * perPage
      return Promise.resolve(
        jsonResponse(items.slice(start, start + perPage), {
          headers: {
            'X-WP-Total': '120',
            'X-WP-TotalPages': String(Math.ceil(120 / perPage)),
          },
        }),
      )
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const { docs, payload } = createFakePayload()

    const result = await syncWordPressMediaWithClient({
      client,
      collection: 'media',
      options: { perPage: 50 },
      payload,
    })

    expect(result.imported).toBe(120)
    expect(result.failed).toBe(0)
    expect(docs).toHaveLength(120)
  })

  it('reports orphaned WordPress media without deleting anything', async () => {
    const items = [
      createMockMediaItem({ id: 1 }),
      createMockMediaItem({ id: 2 }),
      createMockMediaItem({ id: 3 }),
    ]

    const fetchMock = vi.fn((_url: Request | string | URL, init?: RequestInit) => {
      expect(init?.method ?? 'GET').toBe('GET')
      return Promise.resolve(
        jsonResponse(items, {
          headers: {
            'X-WP-Total': '3',
            'X-WP-TotalPages': '1',
          },
        }),
      )
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const { payload } = createFakePayload([{ id: 'p-1', wordpress: { attachmentId: 2 } }])

    const report = await findOrphanedWordPressMedia({ client, collection: 'media', payload })

    expect(report.totalWordPress).toBe(3)
    expect(report.totalPayload).toBe(1)
    expect(report.linkedCount).toBe(1)
    expect(report.orphaned.map((i) => i.id)).toEqual([1, 3])
  })
})
