import { describe, expect, it, vi } from 'vitest'

import { deleteFromWordPress } from '../src/storage/delete.js'
import { createLogger } from '../src/utils/logger.js'
import { WordPressClient } from '../src/wordpress/client.js'
import {
  WordPressAuthenticationError,
  WordPressDeleteError,
} from '../src/wordpress/errors.js'
import { createMockMediaItem, jsonResponse, requestUrlString } from './helpers.js'

const BASE_OPTS = {
  applicationPassword: 'test pass 1234 5678',
  endpoint: 'https://media.example.com',
  logging: { enabled: false },
  retryAttempts: 0,
  username: 'media-bot',
}

describe('Delete from WordPress', () => {
  it('deletes attachment with force=true by default', async () => {
    let requestedUrl = ''
    const fetchMock = vi.fn((url: Request | string | URL) => {
      requestedUrl = requestUrlString(url)
      return Promise.resolve(
        jsonResponse({ deleted: true, previous: createMockMediaItem({ id: 555 }) }),
      )
    })

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    const result = await deleteFromWordPress({ attachmentId: 555, client })

    expect(requestedUrl).toContain('/wp-json/wp/v2/media/555?force=true')
    expect(result.deleted).toBe(true)
    expect(result.previous?.id).toBe(555)
  })

  it('throws WordPressDeleteError for missing attachment (404)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ code: 'rest_post_invalid_id', message: 'Invalid post ID.' }, { status: 404 }),
      )

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    await expect(deleteFromWordPress({ attachmentId: 99999, client })).rejects.toBeInstanceOf(
      WordPressDeleteError,
    )
  })

  it('throws WordPressDeleteError on permission failure (403) when continueOnError is false', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ code: 'rest_cannot_delete', message: 'Forbidden.' }, { status: 403 }),
      )

    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    await expect(deleteFromWordPress({ attachmentId: 42, client })).rejects.toMatchObject({
      name: 'WordPressDeleteError',
      statusCode: 403,
    })

    // Direct client call raises WordPressAuthenticationError
    await expect(client.deleteMedia(42)).rejects.toBeInstanceOf(WordPressAuthenticationError)
  })

  it('logs and returns deleted=false when continueOnError is true on API failure (500)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: 'Server error' }, { status: 500 }))

    const logger = createLogger({ enabled: true, level: 'error' })
    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock, logger })

    const result = await deleteFromWordPress({
      attachmentId: 77,
      client,
      continueOnError: true,
      logger,
    })

    expect(result.deleted).toBe(false)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('rejects invalid attachment IDs', async () => {
    const fetchMock = vi.fn()
    const client = new WordPressClient({ ...BASE_OPTS, fetch: fetchMock })
    await expect(deleteFromWordPress({ attachmentId: -1, client })).rejects.toBeInstanceOf(
      WordPressDeleteError,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
