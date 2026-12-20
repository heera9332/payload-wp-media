import type { CollectionConfig, Config, GroupField, PayloadRequest } from 'payload'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createWordPressMediaEndpoints } from '../src/endpoints/handlers.js'
import { wordpressMedia } from '../src/plugin.js'
import { clearRuntime, getRuntime, registerRuntime } from '../src/runtime.js'
import { WordPressStorageAdapter } from '../src/storage/adapter.js'
import { getThumbnailURL, getURL } from '../src/storage/url.js'
import { createLogger } from '../src/utils/logger.js'
import { validateAndResolveOptions } from '../src/utils/validation.js'
import { WordPressClient } from '../src/wordpress/client.js'
import { WordPressMediaError } from '../src/wordpress/errors.js'
import { createMockMediaItem, jsonResponse, requestUrlString } from './helpers.js'

function createBaseConfig(mediaOverrides?: Partial<CollectionConfig>): Config {
  return {
    collections: [
      {
        slug: 'posts',
        fields: [{ name: 'title', type: 'text' }],
      },
      {
        slug: 'media',
        fields: [{ name: 'alt', type: 'text' }],
        upload: true,
        ...mediaOverrides,
      },
    ],
    secret: 'test-secret',
  } as Config
}

afterEach(() => {
  clearRuntime()
  vi.restoreAllMocks()
})

describe('wordpressMedia Payload 3.x Plugin', () => {
  it('adds nested wordpress fields with unique attachmentId, configures upload, endpoints, bin, and admin UI', () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    expect(media).toBeDefined()

    const wpField = media?.fields?.find(
      (f) => 'name' in f && f.name === 'wordpress',
    ) as GroupField
    expect(wpField).toBeDefined()
    expect(wpField.type).toBe('group')

    const upload = media?.upload as Record<string, unknown>
    expect(upload.adapter).toBe('wordpress')
    expect(upload.disableLocalStorage).toBe(true)
    expect(typeof upload.adminThumbnail).toBe('function')
    expect(Array.isArray(upload.handlers)).toBe(true)

    expect(media?.hooks?.beforeChange?.length).toBeGreaterThan(0)
    expect(media?.hooks?.afterRead?.length).toBeGreaterThan(0)
    expect(media?.hooks?.afterDelete?.length).toBeGreaterThan(0)

    expect(result.endpoints?.map((e) => e.path)).toEqual(
      expect.arrayContaining([
        '/wordpress-media/status',
        '/wordpress-media/test-connection',
        '/wordpress-media/sync',
      ]),
    )
    expect(result.bin?.some((b) => b.key === 'wordpress-media:sync')).toBe(true)
    expect(result.admin?.components?.beforeDashboard).toContain(
      '@zoro-dev/payload-wordpress-media/rsc#MediaSettings',
    )
  })

  it('preserves wordpress schema fields when plugin is disabled without registering hooks/endpoints', () => {
    const plugin = wordpressMedia({
      enabled: false,
      endpoint: '',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    expect(media?.fields?.some((f) => 'name' in f && f.name === 'wordpress')).toBe(true)
    expect(result.endpoints ?? []).toHaveLength(0)
    expect(media?.hooks?.afterDelete ?? []).toHaveLength(0)
  })

  it('fails early when target collection is missing or does not have upload enabled', () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      collection: 'nonexistent',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      username: 'media-admin',
    })
    expect(() => plugin(createBaseConfig())).toThrow(WordPressMediaError)

    const nonUploadPlugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      collection: 'posts',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      username: 'media-admin',
    })
    expect(() => nonUploadPlugin(createBaseConfig())).toThrow(WordPressMediaError)
  })

  it('afterRead restores external WordPress URL and thumbnailURL', async () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const afterRead = media?.hooks?.afterRead?.[0]
    expect(afterRead).toBeDefined()

    const doc = {
      id: '1',
      thumbnailURL: '/api/media/file/local-thumb.jpg',
      url: '/api/media/file/ngo-banner.jpg',
      wordpress: {
        attachmentId: 1842,
        sizes: {
          thumbnail: 'https://media.example.com/wp-content/uploads/2026/10/ngo-banner-150x150.jpg',
        },
        url: 'https://media.example.com/wp-content/uploads/2026/10/ngo-banner.jpg',
      },
    }

    const updated = (await afterRead!({
      collection: media!,
      context: {},
      doc,
      req: {} as PayloadRequest,
    })) as typeof doc

    expect(updated.url).toBe('https://media.example.com/wp-content/uploads/2026/10/ngo-banner.jpg')
    expect(updated.thumbnailURL).toBe(
      'https://media.example.com/wp-content/uploads/2026/10/ngo-banner-150x150.jpg',
    )
    expect(getURL(updated)).toBe(updated.url)
    expect(getThumbnailURL(updated)).toBe(updated.thumbnailURL)
  })

  it('upload handler redirects to WordPress URL directly when proxy is disabled', async () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      proxy: false,
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const upload = media?.upload as { handlers: Array<(req: PayloadRequest, args: Record<string, unknown>) => Promise<Response | undefined>> }
    const response = await upload.handlers[0]({} as PayloadRequest, {
      doc: {
        id: '1',
        wordpress: {
          url: 'https://media.example.com/wp-content/uploads/2026/10/ngo-banner.jpg',
        },
      },
      params: { collection: 'media', filename: 'ngo-banner.jpg' },
    })

    expect(response?.status).toBe(302)
    expect(response?.headers.get('location')).toBe(
      'https://media.example.com/wp-content/uploads/2026/10/ngo-banner.jpg',
    )
  })

  it('protects admin endpoints and never exposes the application password', async () => {
    const { options } = validateAndResolveOptions({
      applicationPassword: 'super-secret-app-password',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      username: 'media-admin',
    })
    const logger = createLogger({ enabled: false })
    const fetchMock = vi.fn((url: Request | string | URL) => {
      const target = requestUrlString(url)
      if (target.endsWith('/wp-json')) {
        return Promise.resolve(
          jsonResponse({ namespaces: ['wp/v2'] }, { headers: { 'x-wp-version': '6.7' } }),
        )
      }
      if (target.includes('/users/me')) {
        return Promise.resolve(
          jsonResponse({
            id: 1,
            capabilities: { delete_posts: true, upload_files: true },
            username: 'media-admin',
          }),
        )
      }
      return Promise.resolve(
        jsonResponse([createMockMediaItem()], {
          headers: { 'X-WP-Total': '1', 'X-WP-TotalPages': '1' },
        }),
      )
    })

    const client = new WordPressClient({
      applicationPassword: options.applicationPassword,
      endpoint: options.endpoint,
      fetch: fetchMock,
      logger,
      username: options.username,
    })
    const adapter = new WordPressStorageAdapter({ client, logger, options })
    const fakePayload = {} as PayloadRequest['payload']
    registerRuntime(fakePayload, { adapter, client, logger, options })

    const [statusEndpoint, testEndpoint] = createWordPressMediaEndpoints()

    // Unauthenticated request returns 401
    const unauth = await statusEndpoint.handler({ payload: fakePayload } as PayloadRequest)
    expect(unauth.status).toBe(401)

    // Authenticated status never exposes password
    const authStatus = await statusEndpoint.handler({
      payload: fakePayload,
      user: { id: 'u1' },
    } as unknown as PayloadRequest)
    expect(authStatus.status).toBe(200)
    const statusBody = await authStatus.text()
    expect(statusBody).not.toContain('super-secret-app-password')
    expect(JSON.parse(statusBody)).toMatchObject({
      authenticatedUser: 'media-admin',
      collection: 'media',
      endpoint: 'https://media.example.com',
    })

    // Test connection endpoint works cleanly
    const testRes = await testEndpoint.handler({
      payload: fakePayload,
      user: { id: 'u1' },
    } as unknown as PayloadRequest)
    expect(testRes.status).toBe(200)
    expect(await testRes.json()).toMatchObject({
      canDelete: true,
      canUpload: true,
      success: true,
    })
    expect(getRuntime(fakePayload)).toBeDefined()
  })
})
