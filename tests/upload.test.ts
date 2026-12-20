import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'

import { replaceInWordPress } from '../src/storage/replace.js'
import { uploadToWordPress } from '../src/storage/upload.js'
import { WordPressClient } from '../src/wordpress/client.js'
import { WordPressUploadError } from '../src/wordpress/errors.js'
import { createMockMediaItem, jsonResponse, requestUrlString } from './helpers.js'

const BASE_OPTS = {
  applicationPassword: 'test pass 1234 5678',
  endpoint: 'https://media.example.com',
  logging: { enabled: false },
  retryAttempts: 2,
  retryBaseDelayMs: 1,
  username: 'media-bot',
}

describe('Upload & Replace', () => {
  it('uploads JPEG binary directly without base64 encoding and maps metadata', async () => {
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])
    let capturedHeaders: Record<string, string> = {}
    let capturedBodyBytes: null | Uint8Array = null

    const fetchMock = vi.fn((_url: Request | string | URL, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string>
      if (init?.body instanceof Uint8Array) {
        capturedBodyBytes = init.body
      }
      return Promise.resolve(
        jsonResponse(
          createMockMediaItem({
            id: 1842,
            slug: 'ngo-banner',
            mime_type: 'image/jpeg',
            source_url: 'https://media.example.com/wp-content/uploads/2026/10/ngo-banner.jpg',
          }),
          { status: 201 },
        ),
      )
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const result = await uploadToWordPress({
      client,
      file: {
        buffer: jpegBytes,
        filename: 'ngo-banner.jpg',
        mimeType: 'image/jpeg',
      },
    })

    expect(capturedHeaders['Content-Type']).toBe('image/jpeg')
    expect(capturedHeaders['Content-Disposition']).toBe('attachment; filename="ngo-banner.jpg"')
    expect(capturedHeaders.Authorization).toMatch(/^Basic /)
    expect(Buffer.from(capturedBodyBytes!)).toEqual(jpegBytes)
    expect(result.attachmentId).toBe(1842)
    expect(result.url).toBe('https://media.example.com/wp-content/uploads/2026/10/ngo-banner.jpg')
    expect(result.width).toBe(1920)
    expect(result.height).toBe(1080)
    expect(result.wordpress.sizes?.thumbnail).toContain('-150x150.jpg')
  })

  it('uploads PNG and PDF files with accurate MIME types', async () => {
    const fetchMock = vi.fn((_url: Request | string | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>
      return Promise.resolve(
        jsonResponse(
          createMockMediaItem({
            id: headers['Content-Type'] === 'application/pdf' ? 2002 : 2001,
            mime_type: headers['Content-Type'],
          }),
          { status: 201 },
        ),
      )
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })

    const png = await uploadToWordPress({
      client,
      file: {
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        filename: 'logo.png',
        mimeType: 'image/png',
      },
    })
    expect(png.mimeType).toBe('image/png')
    expect(png.attachmentId).toBe(2001)

    const pdf = await uploadToWordPress({
      client,
      file: {
        buffer: Buffer.from('%PDF-1.7'),
        filename: 'report.pdf',
        mimeType: 'application/pdf',
      },
    })
    expect(pdf.mimeType).toBe('application/pdf')
    expect(pdf.attachmentId).toBe(2002)
  })

  it('streams large files from tempFilePath without base64 encoding', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wp-media-test-'))
    const filePath = path.join(tmpDir, 'large.bin')
    const largeBuffer = Buffer.alloc(2 * 1024 * 1024, 0xab)
    await fs.writeFile(filePath, largeBuffer)

    try {
      let receivedSize = 0
      let sawStream = false
      const fetchMock = vi.fn(async (_url: Request | string | URL, init?: RequestInit) => {
        if (init?.body instanceof ReadableStream) {
          sawStream = true
          const reader = init.body.getReader()
          while (true) {
            const { done, value } = await reader.read()
            if (done) {
              break
            }
            receivedSize += value.byteLength
          }
        }
        return jsonResponse(
          createMockMediaItem({ id: 3001, mime_type: 'application/octet-stream' }),
          { status: 201 },
        )
      })

      const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
      const result = await uploadToWordPress({
        client,
        file: {
          filename: 'large.bin',
          mimeType: 'application/octet-stream',
          tempFilePath: filePath,
        },
      })

      expect(sawStream).toBe(true)
      expect(receivedSize).toBe(largeBuffer.byteLength)
      expect(result.attachmentId).toBe(3001)
    } finally {
      await fs.rm(tmpDir, { force: true, recursive: true })
    }
  })

  it('retries transient 503/429 errors and succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'Rate limited' }, { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({ message: 'Gateway down' }, { status: 503 }))
      .mockResolvedValueOnce(jsonResponse(createMockMediaItem({ id: 4001 }), { status: 201 }))

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const result = await uploadToWordPress({
      client,
      file: {
        buffer: Buffer.from('hello'),
        filename: 'retry.jpg',
        mimeType: 'image/jpeg',
      },
    })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(result.attachmentId).toBe(4001)
  })

  it('throws WordPressUploadError on non-retryable 400 error without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(
        { code: 'rest_upload_invalid', message: 'File type not permitted' },
        { status: 400 },
      ),
    )

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    await expect(
      uploadToWordPress({
        client,
        file: {
          buffer: Buffer.from('bad'),
          filename: 'bad.jpg',
          mimeType: 'image/jpeg',
        },
      }),
    ).rejects.toBeInstanceOf(WordPressUploadError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts upload on timeout', async () => {
    const fetchMock = vi.fn((_url: Request | string | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'TimeoutError'))
        })
      })
    })

    const client = new WordPressClient({
      ...BASE_OPTS,
      fetch: fetchMock,
      retryAttempts: 0,
      timeout: 30,
    })

    await expect(
      uploadToWordPress({
        client,
        file: {
          buffer: Buffer.from('slow'),
          filename: 'slow.jpg',
          mimeType: 'image/jpeg',
        },
      }),
    ).rejects.toMatchObject({
      code: 'TIMEOUT',
      operation: 'upload',
    })
  })

  it('rejects MIME types outside the configured allowlist', async () => {
    const fetchMock = vi.fn()
    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })

    await expect(
      uploadToWordPress({
        allowedMimeTypes: ['image/*'],
        client,
        file: {
          buffer: Buffer.from('%PDF'),
          filename: 'doc.pdf',
          mimeType: 'application/pdf',
        },
      }),
    ).rejects.toThrow(/not allowed/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('replaces media safely: uploads new file, preserves metadata, and deletes old attachment', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn((url: Request | string | URL, init?: RequestInit) => {
      const target = requestUrlString(url)
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${target}`)

      if (method === 'GET' && target.includes('/wp-json/wp/v2/media/100')) {
        return Promise.resolve(
          jsonResponse(
            createMockMediaItem({
              id: 100,
              alt_text: 'Original Alt',
              caption: { raw: 'Original Caption', rendered: '<p>Original Caption</p>' },
            }),
          ),
        )
      }
      if (method === 'POST' && target.endsWith('/wp-json/wp/v2/media')) {
        return Promise.resolve(jsonResponse(createMockMediaItem({ id: 200 }), { status: 201 }))
      }
      if (method === 'POST' && target.includes('/wp-json/wp/v2/media/200')) {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
          string,
          string
        >
        return Promise.resolve(
          jsonResponse(
            createMockMediaItem({
              id: 200,
              alt_text: body.alt_text,
              caption: { raw: body.caption, rendered: `<p>${body.caption}</p>` },
            }),
          ),
        )
      }
      if (method === 'DELETE' && target.includes('/wp-json/wp/v2/media/100')) {
        return Promise.resolve(
          jsonResponse({ deleted: true, previous: createMockMediaItem({ id: 100 }) }),
        )
      }
      return Promise.resolve(jsonResponse({}, { status: 404 }))
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const replaced = await replaceInWordPress({
      client,
      deletePrevious: true,
      file: {
        buffer: Buffer.from('new-image'),
        filename: 'updated.jpg',
        mimeType: 'image/jpeg',
        previousAttachmentId: 100,
      },
      forceDelete: true,
    })

    expect(replaced.attachmentId).toBe(200)
    expect(replaced.wordpress.altText).toBe('Original Alt')
    expect(calls.some((c) => c.startsWith('DELETE') && c.includes('/media/100?force=true'))).toBe(
      true,
    )
  })
})
