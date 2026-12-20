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

  it('adds configured WordPress endpoint origin to upload.skipSafeFetch without using wildcard true', () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'http://localhost:8080',
      logging: { enabled: false },
      security: { allowInsecureHttp: true },
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const upload = media?.upload as Record<string, unknown>
    expect(upload.skipSafeFetch).toEqual([
      {
        hostname: 'localhost',
        port: '8080',
        protocol: 'http',
      },
    ])
  })

  it('beforeOperation prefetches original image from wordpress.url when cropping', async () => {
    const imageBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02])
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(imageBytes, {
        headers: { 'content-type': 'image/jpeg' },
        status: 200,
      }),
    )

    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'http://localhost:8080',
      logging: { enabled: false },
      security: { allowInsecureHttp: true },
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const beforeOperation = media?.hooks?.beforeOperation?.[0]
    expect(beforeOperation).toBeDefined()

    const findByID = vi.fn(() =>
      Promise.resolve({
        id: 'media-1',
        filename: 'photo.jpg',
        focalX: 50,
        focalY: 50,
        url: '/api/media/file/photo.jpg',
        wordpress: {
          filename: 'photo.jpg',
          mimeType: 'image/jpeg',
          url: 'http://localhost:8080/wp-content/uploads/2026/10/photo.jpg',
        },
      }),
    )

    const req = {
      payload: { findByID },
      query: {
        uploadEdits: {
          crop: { height: 50, unit: '%', width: 50, x: 10, y: 10 },
          focalPoint: { x: 50, y: 50 },
        },
      },
      user: { id: 'u1' },
    } as unknown as PayloadRequest

    await beforeOperation!({
      args: { id: 'media-1', collection: media!, data: {}, overrideAccess: false } as never,
      collection: media!,
      context: {},
      operation: 'update',
      req,
    })

    expect(findByID).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:8080/wp-content/uploads/2026/10/photo.jpg',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(req.file?.name).toBe('photo.jpg')
    expect(req.file?.mimetype).toBe('image/jpeg')
    expect(req.file?.data).toEqual(imageBytes)
    expect(req.file?.size).toBe(imageBytes.byteLength)
  })

  it('beforeOperation skips fetching when focalPoint is unchanged and no crop is requested', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://media.example.com',
      logging: { enabled: false },
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const beforeOperation = media?.hooks?.beforeOperation?.[0]
    const findByID = vi.fn(() =>
      Promise.resolve({
        id: 'media-1',
        focalX: 50,
        focalY: 50,
        wordpress: { url: 'https://media.example.com/wp-content/uploads/2026/10/photo.jpg' },
      }),
    )

    const req = {
      payload: { findByID },
      query: { uploadEdits: { focalPoint: { x: 50, y: 50 } } },
      user: { id: 'u1' },
    } as unknown as PayloadRequest

    await beforeOperation!({
      args: { id: 'media-1', collection: media!, data: {}, overrideAccess: false } as never,
      collection: media!,
      context: {},
      operation: 'update',
      req,
    })

    expect(findByID).toHaveBeenCalledTimes(1)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(req.file).toBeUndefined()
  })

  it('proxy: true rewrites url, thumbnailURL, wordpress.url, and wordpress.sizes in afterRead', async () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://hidden-wp.internal.example',
      logging: { enabled: false },
      proxy: true,
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const afterRead = media?.hooks?.afterRead?.[0]

    const doc = {
      id: '1',
      filename: 'ngo-banner.jpg',
      url: 'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner.jpg',
      wordpress: {
        attachmentId: 1842,
        filename: 'ngo-banner.jpg',
        sizes: {
          medium:
            'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner-300x169.jpg',
          thumbnail:
            'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner-150x150.jpg',
        },
        url: 'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner.jpg',
      },
    }

    const publicDoc = (await afterRead!({
      collection: media!,
      context: {},
      doc,
      req: { payload: { config: { routes: { api: '/api' }, serverURL: '' } } } as PayloadRequest,
    })) as { thumbnailURL?: string } & typeof doc

    expect(publicDoc.url).toBe('/api/media/file/ngo-banner.jpg')
    expect(publicDoc.thumbnailURL).toBe('/api/media/file/ngo-banner.jpg?size=thumbnail')
    expect(publicDoc.wordpress.url).toBe('/api/media/file/ngo-banner.jpg')
    expect(publicDoc.wordpress.sizes?.thumbnail).toBe('/api/media/file/ngo-banner.jpg?size=thumbnail')
    expect(publicDoc.wordpress.sizes?.medium).toBe('/api/media/file/ngo-banner.jpg?size=medium')
    expect(JSON.stringify(publicDoc)).not.toContain('hidden-wp.internal.example')
  })

  it('proxy: true preserves raw WordPress URLs for internal context reads', async () => {
    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://hidden-wp.internal.example',
      logging: { enabled: false },
      proxy: true,
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const afterRead = media?.hooks?.afterRead?.[0]

    const wpUrl = 'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner.jpg'
    const doc = {
      id: '1',
      filename: 'ngo-banner.jpg',
      wordpress: { attachmentId: 1842, url: wpUrl },
    }

    const internalDoc = (await afterRead!({
      collection: media!,
      context: { skipWordPressMedia: true },
      doc,
      req: {} as PayloadRequest,
    })) as typeof doc

    expect(internalDoc.wordpress.url).toBe(wpUrl)
  })

  it('proxy: true streams file and ?size= variant from DB lookup when checkFileAccess omits doc', async () => {
    const wpThumb =
      'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner-150x150.jpg'
    const thumbBytes = Buffer.from('fake-thumb-bytes')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(thumbBytes, {
        headers: {
          'content-length': String(thumbBytes.byteLength),
          'content-type': 'image/jpeg',
        },
        status: 200,
      }),
    )

    const plugin = wordpressMedia({
      applicationPassword: 'secret pass 1234',
      endpoint: 'https://hidden-wp.internal.example',
      logging: { enabled: false },
      proxy: true,
      username: 'media-admin',
    })

    const result = plugin(createBaseConfig())
    const media = result.collections?.find((c) => c.slug === 'media')
    const upload = media?.upload as {
      handlers: Array<
        (req: PayloadRequest, args: Record<string, unknown>) => Promise<Response | undefined>
      >
    }

    const findOne = vi.fn(() =>
      Promise.resolve({
        id: '1',
        filename: 'ngo-banner.jpg',
        wordpress: {
          sizes: { thumbnail: wpThumb },
          url: 'https://hidden-wp.internal.example/wp-content/uploads/2026/10/ngo-banner.jpg',
        },
      }),
    )

    const req = {
      headers: new Headers(),
      payload: { db: { findOne } },
      searchParams: new URLSearchParams('size=thumbnail'),
    } as unknown as PayloadRequest

    const response = await upload.handlers[0](req, {
      doc: undefined,
      params: { collection: 'media', filename: 'ngo-banner.jpg' },
    })

    expect(findOne).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledWith(
      wpThumb,
      expect.objectContaining({ method: 'GET', redirect: 'manual' }),
    )
    expect(response?.status).toBe(200)
    expect(response?.headers.get('content-type')).toBe('image/jpeg')
    expect(response?.headers.get('location')).toBeNull()
    expect(Buffer.from(await response!.arrayBuffer())).toEqual(thumbBytes)
  })
})
