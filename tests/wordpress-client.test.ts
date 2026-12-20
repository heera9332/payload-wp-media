import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLogger, redactSecrets } from '../src/utils/logger.js'
import {
  sanitizeFilename,
  validateAndResolveOptions,
  validateEndpointURL,
} from '../src/utils/validation.js'
import { createBasicAuthHeader } from '../src/wordpress/auth.js'
import { testWordPressConnection, WordPressClient } from '../src/wordpress/client.js'
import {
  WordPressAuthenticationError,
  WordPressMediaError,
} from '../src/wordpress/errors.js'
import { createMockMediaItem, jsonResponse, requestUrlString } from './helpers.js'

const TEST_PASSWORD = 'abcd efgh ijkl mnop'
const TEST_USER = 'payload-media'
const TEST_ENDPOINT = 'https://media.example.com'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('Configuration & URL Validation', () => {
  it('accepts valid HTTPS configuration and applies sensible defaults', () => {
    const { options, warnings } = validateAndResolveOptions({
      applicationPassword: TEST_PASSWORD,
      endpoint: 'https://media.example.com/',
      username: TEST_USER,
    })

    expect(warnings).toHaveLength(0)
    expect(options.endpoint).toBe('https://media.example.com')
    expect(options.collection).toBe('media')
    expect(options.enabled).toBe(true)
    expect(options.delete.enabled).toBe(true)
    expect(options.delete.force).toBe(true)
    expect(options.upload.timeout).toBe(30_000)
    expect(options.upload.retryAttempts).toBe(2)
  })

  it('rejects missing endpoint', () => {
    expect(() =>
      validateAndResolveOptions({
        applicationPassword: TEST_PASSWORD,
        endpoint: '',
        username: TEST_USER,
      }),
    ).toThrow(WordPressMediaError)
  })

  it('rejects missing credentials when enabled', () => {
    expect(() =>
      validateAndResolveOptions({
        endpoint: TEST_ENDPOINT,
        username: TEST_USER,
      }),
    ).toThrow(/applicationPassword/i)

    expect(() =>
      validateAndResolveOptions({
        applicationPassword: TEST_PASSWORD,
        endpoint: TEST_ENDPOINT,
      }),
    ).toThrow(/username/i)
  })

  it('rejects invalid URLs, unsupported protocols, embedded credentials, and metadata SSRF hosts', () => {
    expect(() => validateEndpointURL('not-a-url')).toThrow(WordPressMediaError)
    expect(() => validateEndpointURL('ftp://media.example.com')).toThrow(WordPressMediaError)
    expect(() => validateEndpointURL('file:///etc/passwd')).toThrow(WordPressMediaError)
    expect(() => validateEndpointURL('https://user:pass@media.example.com')).toThrow(
      WordPressMediaError,
    )
    expect(() => validateEndpointURL('http://169.254.169.254/latest/meta-data')).toThrow(
      /SSRF/i,
    )
    expect(() => validateEndpointURL('http://metadata.google.internal')).toThrow(/SSRF/i)
    expect(() =>
      validateEndpointURL('http://127.0.0.1:8080', { disallowPrivateIPs: true }),
    ).toThrow(/private/i)
  })

  it('warns on HTTP in development and rejects HTTP in production by default', () => {
    vi.stubEnv('NODE_ENV', 'development')
    const devResult = validateEndpointURL('http://localhost:8080')
    expect(devResult.isInsecureHttp).toBe(true)
    expect(devResult.warning).toBeDefined()

    vi.stubEnv('NODE_ENV', 'production')
    expect(() => validateEndpointURL('http://media.example.com')).toThrow(/HTTPS/i)

    const allowed = validateEndpointURL('http://media.example.com', { allowInsecureHttp: true })
    expect(allowed.isInsecureHttp).toBe(true)
  })

  it('sanitizes untrusted filenames to block traversal and header injection', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd')
    expect(sanitizeFilename('..\\..\\secret.jpg')).toBe('secret.jpg')
    expect(sanitizeFilename('bad\r\nX-Injected: yes "file".JPG')).toBe(
      'badX-Injected-yes-file.jpg',
    )
    expect(sanitizeFilename('my banner image (final).PNG')).toBe('my-banner-image-final.png')
    expect(sanitizeFilename('')).toMatch(/^upload-\d+$/)
  })
})

describe('Authentication & Secret Redaction', () => {
  it('generates correct HTTP Basic Authorization header', () => {
    const header = createBasicAuthHeader({
      applicationPassword: TEST_PASSWORD,
      username: TEST_USER,
    })
    const expected = `Basic ${Buffer.from(`${TEST_USER}:${TEST_PASSWORD}`, 'utf8').toString('base64')}`
    expect(header).toBe(expected)
  })

  it('rejects empty credentials or usernames containing colons', () => {
    expect(() => createBasicAuthHeader({ applicationPassword: '', username: TEST_USER })).toThrow(
      WordPressAuthenticationError,
    )
    expect(() =>
      createBasicAuthHeader({ applicationPassword: TEST_PASSWORD, username: 'bad:user' }),
    ).toThrow(WordPressAuthenticationError)
  })

  it('never logs credentials or Authorization headers', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const authHeader = createBasicAuthHeader({
      applicationPassword: TEST_PASSWORD,
      username: TEST_USER,
    })
    const logger = createLogger({ enabled: true, level: 'debug' }, [TEST_PASSWORD, authHeader])

    logger.error(`Failed with Authorization: ${authHeader} and password ${TEST_PASSWORD}`, {
      applicationPassword: TEST_PASSWORD,
      authorization: authHeader,
      nested: { note: `raw=${TEST_PASSWORD}` },
    })

    const logged = JSON.stringify(errorSpy.mock.calls)
    expect(logged).not.toContain(TEST_PASSWORD)
    expect(logged).not.toContain(authHeader)
    expect(logged).toContain('[REDACTED]')

    expect(redactSecrets(`Basic dXNlcjpwYXNzMTIzNDU=`)).toBe('Basic [REDACTED]')
  })
})

describe('WordPressClient', () => {
  it('throws WordPressAuthenticationError on 401 without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { code: 'rest_cannot_create', message: 'Invalid application password' },
        { status: 401 },
      ),
    )

    const client = new WordPressClient({
      applicationPassword: TEST_PASSWORD,
      endpoint: TEST_ENDPOINT,
      fetch: fetchMock,
      logging: { enabled: false },
      retryAttempts: 3,
      retryBaseDelayMs: 1,
      username: TEST_USER,
    })

    await expect(client.getMedia(1)).rejects.toBeInstanceOf(WordPressAuthenticationError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('handles unexpected non-JSON WordPress responses safely', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('<html>Bad response</html>', { status: 200 }))

    const client = new WordPressClient({
      applicationPassword: TEST_PASSWORD,
      endpoint: TEST_ENDPOINT,
      fetch: fetchMock,
      logging: { enabled: false },
      username: TEST_USER,
    })

    await expect(client.getMedia(10)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      operation: 'get',
    })
  })

  it('verifies connection, REST namespace, auth, capabilities, and media access', async () => {
    const fetchMock = vi.fn((url: Request | string | URL) => {
      const target = requestUrlString(url)
      if (target.endsWith('/wp-json')) {
        return Promise.resolve(
          jsonResponse(
            { name: 'Media WP', namespaces: ['oembed/1.0', 'wp/v2'] },
            { headers: { 'x-wp-version': '6.7.2' } },
          ),
        )
      }
      if (target.includes('/wp-json/wp/v2/users/me')) {
        return Promise.resolve(
          jsonResponse({
            id: 7,
            capabilities: { delete_posts: true, upload_files: true },
            username: 'media-admin',
          }),
        )
      }
      if (target.includes('/wp-json/wp/v2/media')) {
        return Promise.resolve(jsonResponse([createMockMediaItem()]))
      }
      return Promise.resolve(jsonResponse({}, { status: 404 }))
    })

    const result = await testWordPressConnection({
      applicationPassword: TEST_PASSWORD,
      endpoint: TEST_ENDPOINT,
      fetch: fetchMock,
      logging: { enabled: false },
      username: TEST_USER,
    })

    expect(result).toEqual({
      canDelete: true,
      canUpload: true,
      success: true,
      username: 'media-admin',
      wordpressVersion: '6.7.2',
    })
    expect(JSON.stringify(result)).not.toContain(TEST_PASSWORD)
  })

  it('returns structured failure from testConnection when REST namespace is missing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ namespaces: ['oembed/1.0'] }))

    const result = await testWordPressConnection({
      applicationPassword: TEST_PASSWORD,
      endpoint: TEST_ENDPOINT,
      fetch: fetchMock,
      logging: { enabled: false },
      username: TEST_USER,
    })

    expect(result.success).toBe(false)
    expect(result.canUpload).toBe(false)
    expect(result.canDelete).toBe(false)
    expect(result.error).toMatch(/wp\/v2/)
  })
})
