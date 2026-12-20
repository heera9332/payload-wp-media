import type { LoggingOptions, SecurityOptions, WordPressConnectionTestResult } from '../types.js'
import type { PluginLogger } from '../utils/logger.js'
import type {
  WordPressApiIndex,
  WordPressDeleteResponse,
  WordPressErrorPayload,
  WordPressListMediaOptions,
  WordPressListMediaResult,
  WordPressMediaItem,
  WordPressUpdateMediaInput,
  WordPressUploadMediaInput,
  WordPressUserMe,
} from './types.js'

import {
  DEFAULT_RETRY_ATTEMPTS,
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_RETRY_MAX_DELAY_MS,
  DEFAULT_SYNC_PER_PAGE,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  MAX_SYNC_PER_PAGE,
  NON_RETRYABLE_STATUS_CODES,
  RETRYABLE_STATUS_CODES,
} from '../constants.js'
import { createLogger } from '../utils/logger.js'
import { normalizeMimeType } from '../utils/mime.js'
import { sanitizeFilename, validateEndpointURL } from '../utils/validation.js'
import { createBasicAuthHeader } from './auth.js'
import {
  WordPressAuthenticationError,
  WordPressConnectionError,
  WordPressDeleteError,
  WordPressMediaError,
  type WordPressOperation,
  WordPressUploadError,
} from './errors.js'

export interface WordPressClientOptions {
  applicationPassword: string
  endpoint: string
  fetch?: typeof globalThis.fetch
  logger?: PluginLogger
  logging?: LoggingOptions
  retryAttempts?: number
  retryBaseDelayMs?: number
  retryMaxDelayMs?: number
  security?: SecurityOptions
  timeout?: number
  username: string
}

interface RequestOptions {
  body?: (() => BodyInit) | BodyInit
  duplex?: 'half'
  headers?: Record<string, string>
  method: 'DELETE' | 'GET' | 'POST'
  operation: WordPressOperation
  path: string
  query?: Record<string, number | string | undefined>
  timeout?: number
}

function isMediaItem(value: unknown): value is WordPressMediaItem {
  if (!value || typeof value !== 'object') {
    return false
  }
  const obj = value as Record<string, unknown>
  return (
    typeof obj.id === 'number' &&
    typeof obj.source_url === 'string' &&
    obj.source_url.length > 0 &&
    typeof obj.mime_type === 'string'
  )
}

function parseRetryAfterMs(headerValue: null | string): number | undefined {
  if (!headerValue) {
    return undefined
  }
  const seconds = Number(headerValue)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, DEFAULT_RETRY_MAX_DELAY_MS)
  }
  return undefined
}

function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  if (error.name === 'AbortError' || error.name === 'TimeoutError') {
    return true
  }
  if (error instanceof TypeError) {
    return true
  }
  const code = (error as { code?: unknown }).code
  return (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'EAI_AGAIN' ||
    code === 'EPIPE'
  )
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return
  }
  await new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Reusable typed client for the WordPress REST API (`/wp-json/wp/v2/media`).
 * Uses native `fetch`, `AbortController` timeouts, controlled exponential backoff retries,
 * binary/streamed uploads, and strict credential redaction.
 */
export class WordPressClient {
  private readonly authHeader: string
  private readonly endpoint: string
  private readonly fetchImpl: typeof globalThis.fetch
  private readonly logger: PluginLogger
  private readonly retryAttempts: number
  private readonly retryBaseDelayMs: number
  private readonly retryMaxDelayMs: number
  private readonly timeout: number
  private readonly username: string

  constructor(options: WordPressClientOptions) {
    const validated = validateEndpointURL(options.endpoint, options.security)
    this.endpoint = validated.normalizedUrl
    this.username = options.username?.trim() ?? ''
    this.authHeader = createBasicAuthHeader({
      applicationPassword: options.applicationPassword,
      username: this.username,
    })
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.timeout = options.timeout ?? DEFAULT_UPLOAD_TIMEOUT_MS
    this.retryAttempts = options.retryAttempts ?? DEFAULT_RETRY_ATTEMPTS
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS
    this.retryMaxDelayMs = options.retryMaxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS
    this.logger =
      options.logger ??
      createLogger(options.logging, [options.applicationPassword, this.authHeader])

    if (validated.warning) {
      this.logger.warn(validated.warning)
    }
  }

  private buildErrorForNetwork(
    operation: WordPressOperation,
    error: unknown,
    isTimeout: boolean,
  ): WordPressMediaError {
    const rawMsg = error instanceof Error ? error.message : String(error)
    const message = isTimeout
      ? `WordPress ${operation} request timed out after ${this.timeout}ms.`
      : `WordPress ${operation} network request failed: ${rawMsg}`
    const code = isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR'

    switch (operation) {
      case 'connection':
        return new WordPressConnectionError(message, { cause: error, code })
      case 'delete':
        return new WordPressDeleteError(message, { cause: error, code })
      case 'upload':
        return new WordPressUploadError(message, { cause: error, code })
      default:
        return new WordPressMediaError(message, { cause: error, code, operation })
    }
  }

  private buildErrorForStatus(
    operation: WordPressOperation,
    statusCode: number,
    payload: undefined | WordPressErrorPayload,
    fallbackMessage: string,
  ): WordPressMediaError {
    const wordpressMessage = payload?.message || fallbackMessage
    const code = payload?.code
    const message = `WordPress ${operation} failed (${statusCode}): ${wordpressMessage}`

    if (statusCode === 401 || statusCode === 403) {
      return new WordPressAuthenticationError(message, {
        code,
        operation,
        statusCode,
        wordpressMessage,
      })
    }

    switch (operation) {
      case 'connection':
        return new WordPressConnectionError(message, {
          code,
          statusCode,
          wordpressMessage,
        })
      case 'delete':
        return new WordPressDeleteError(message, {
          code,
          statusCode,
          wordpressMessage,
        })
      case 'upload':
        return new WordPressUploadError(message, {
          code,
          statusCode,
          wordpressMessage,
        })
      default:
        return new WordPressMediaError(message, {
          code,
          operation,
          statusCode,
          wordpressMessage,
        })
    }
  }

  private buildURL(
    apiPath: string,
    query?: Record<string, number | string | undefined>,
  ): string {
    const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`
    const url = new URL(`${this.endpoint}${normalizedPath}`)
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value))
        }
      }
    }
    return url.toString()
  }

  private computeBackoffDelay(attempt: number, retryAfterMs?: number): number {
    if (retryAfterMs !== undefined) {
      return retryAfterMs
    }
    const exponential = this.retryBaseDelayMs * 2 ** attempt
    return Math.min(exponential, this.retryMaxDelayMs)
  }

  private async parseJSON<T>(response: Response, operation: WordPressOperation): Promise<T> {
    try {
      return (await response.json()) as T
    } catch (cause) {
      throw new WordPressMediaError(
        `Unexpected non-JSON response from WordPress during ${operation}.`,
        {
          cause,
          code: 'INVALID_RESPONSE',
          operation,
          statusCode: response.status,
        },
      )
    }
  }

  private async request(options: RequestOptions): Promise<Response> {
    const url = this.buildURL(options.path, options.query)
    const timeoutMs = options.timeout ?? this.timeout
    const isBodyFactory = typeof options.body === 'function'

    // If a non-reusable ReadableStream was passed directly, do not retry after sending
    const isOneShotStream =
      !isBodyFactory &&
      options.body !== undefined &&
      typeof ReadableStream !== 'undefined' &&
      options.body instanceof ReadableStream

    const maxAttempts = isOneShotStream ? 0 : this.retryAttempts

    for (let attempt = 0; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController()
      const timer = setTimeout(() => {
        controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, 'TimeoutError'))
      }, timeoutMs)

      try {
        const body = isBodyFactory
          ? (options.body as () => BodyInit)()
          : (options.body as BodyInit | undefined)

        const fetchInit: { duplex?: 'half' } & RequestInit = {
          body,
          headers: {
            Accept: 'application/json',
            Authorization: this.authHeader,
            ...options.headers,
          },
          method: options.method,
          signal: controller.signal,
        }

        if (
          options.duplex ||
          (body !== undefined &&
            typeof ReadableStream !== 'undefined' &&
            body instanceof ReadableStream)
        ) {
          fetchInit.duplex = 'half'
        }

        this.logger.debug(`${options.method} ${options.path} (attempt ${attempt + 1}/${maxAttempts + 1})`)

        const response = await this.fetchImpl(url, fetchInit)

        if (response.ok) {
          return response
        }

        const status = response.status
        const canRetry =
          attempt < maxAttempts &&
          RETRYABLE_STATUS_CODES.has(status) &&
          !NON_RETRYABLE_STATUS_CODES.has(status)

        if (canRetry) {
          const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'))
          const delayMs = this.computeBackoffDelay(attempt, retryAfterMs)
          // Drain body to release socket cleanly before retrying
          await response.text().catch(() => undefined)
          this.logger.warn(
            `Transient HTTP ${status} during ${options.operation}; retrying in ${delayMs}ms (${attempt + 1}/${maxAttempts}).`,
          )
          await sleep(delayMs)
          continue
        }

        let errorPayload: undefined | WordPressErrorPayload
        let rawText = ''
        try {
          rawText = await response.text()
          if (rawText) {
            errorPayload = JSON.parse(rawText) as WordPressErrorPayload
          }
        } catch {
          // Response was not JSON (e.g., HTML error page from proxy/WAF)
        }

        const fallback =
          errorPayload?.message ||
          response.statusText ||
          (rawText ? rawText.slice(0, 200) : 'Unexpected error')

        throw this.buildErrorForStatus(options.operation, status, errorPayload, fallback)
      } catch (error) {
        if (error instanceof WordPressMediaError) {
          throw error
        }

        const isTimeout =
          error instanceof Error &&
          (error.name === 'AbortError' || error.name === 'TimeoutError')

        const canRetry = attempt < maxAttempts && isTransientNetworkError(error)
        if (canRetry) {
          const delayMs = this.computeBackoffDelay(attempt)
          this.logger.warn(
            `Transient ${isTimeout ? 'timeout' : 'network error'} during ${options.operation}; retrying in ${delayMs}ms (${attempt + 1}/${maxAttempts}).`,
          )
          await sleep(delayMs)
          continue
        }

        throw this.buildErrorForNetwork(options.operation, error, isTimeout)
      } finally {
        clearTimeout(timer)
      }
    }

    throw new WordPressMediaError(`WordPress ${options.operation} exhausted retry attempts.`, {
      operation: options.operation,
    })
  }

  /**
   * Deletes a WordPress media attachment.
   * When `force` is true (default), permanently deletes the attachment bypassing trash.
   */
  public async deleteMedia(
    id: number,
    options: { force?: boolean } = {},
  ): Promise<WordPressDeleteResponse> {
    const force = options.force ?? true
    this.logger.info(`Deleting attachment ${id} (force=${force})`)

    const response = await this.request({
      method: 'DELETE',
      operation: 'delete',
      path: `/wp-json/wp/v2/media/${id}`,
      query: { force: force ? 'true' : 'false' },
    })

    const data = await this.parseJSON<unknown>(response, 'delete')
    if (data && typeof data === 'object' && 'deleted' in data) {
      const typed = data as WordPressDeleteResponse
      this.logger.info(`Deleted attachment ${id}`)
      return {
        deleted: Boolean(typed.deleted),
        previous: typed.previous,
      }
    }

    if (isMediaItem(data)) {
      this.logger.info(`Trashed attachment ${id}`)
      return {
        deleted: true,
        previous: data,
      }
    }

    throw new WordPressDeleteError(
      `WordPress returned an unexpected response while deleting attachment ${id}.`,
      {
        code: 'INVALID_RESPONSE',
        statusCode: response.status,
      },
    )
  }

  public getEndpoint(): string {
    return this.endpoint
  }

  /**
   * Fetches a single WordPress media attachment by ID.
   */
  public async getMedia(
    id: number,
    context: 'edit' | 'view' = 'view',
  ): Promise<WordPressMediaItem> {
    const response = await this.request({
      method: 'GET',
      operation: 'get',
      path: `/wp-json/wp/v2/media/${id}`,
      query: context === 'edit' ? { context: 'edit' } : undefined,
    })

    const data = await this.parseJSON<unknown>(response, 'get')
    if (!isMediaItem(data)) {
      throw new WordPressMediaError(
        `WordPress returned an unexpected media payload for attachment ${id}.`,
        {
          code: 'INVALID_RESPONSE',
          operation: 'get',
          statusCode: response.status,
        },
      )
    }

    return data
  }

  public getUsername(): string {
    return this.username
  }

  /**
   * Lists WordPress media attachments with pagination (`X-WP-Total` and `X-WP-TotalPages`).
   */
  public async listMedia(
    options: WordPressListMediaOptions = {},
  ): Promise<WordPressListMediaResult> {
    const page = Math.max(1, Math.floor(options.page ?? 1))
    const perPage = Math.min(MAX_SYNC_PER_PAGE, Math.max(1, Math.floor(options.perPage ?? DEFAULT_SYNC_PER_PAGE)))

    const response = await this.request({
      method: 'GET',
      operation: 'list',
      path: '/wp-json/wp/v2/media',
      query: {
        context: options.context,
        media_type: options.mediaType,
        mime_type: options.mimeType,
        order: options.order,
        orderby: options.orderby,
        page,
        per_page: perPage,
        search: options.search,
      },
    })

    const raw = await this.parseJSON<unknown>(response, 'list')
    if (!Array.isArray(raw)) {
      throw new WordPressMediaError('WordPress returned a non-array response when listing media.', {
        code: 'INVALID_RESPONSE',
        operation: 'list',
        statusCode: response.status,
      })
    }

    const items = raw.filter(isMediaItem)
    const totalHeader = Number(response.headers.get('x-wp-total') ?? items.length)
    const totalPagesHeader = Number(response.headers.get('x-wp-totalpages') ?? 1)

    const total = Number.isFinite(totalHeader) && totalHeader >= 0 ? totalHeader : items.length
    const totalPages =
      Number.isFinite(totalPagesHeader) && totalPagesHeader >= 0 ? totalPagesHeader : 1

    return {
      items,
      page,
      perPage,
      total,
      totalPages,
    }
  }

  /**
   * Verifies connectivity, REST API availability, authentication, media access,
   * and upload/delete capabilities without exposing credentials.
   */
  public async testConnection(): Promise<WordPressConnectionTestResult> {
    try {
      // 1. Verify WordPress REST API index exists and is reachable
      const indexResponse = await this.request({
        method: 'GET',
        operation: 'connection',
        path: '/wp-json',
      })

      const wpVersionHeader = indexResponse.headers.get('x-wp-version')
      const indexData = await this.parseJSON<WordPressApiIndex>(indexResponse, 'connection')

      if (!indexData || !Array.isArray(indexData.namespaces) || !indexData.namespaces.includes('wp/v2')) {
        return {
          canDelete: false,
          canUpload: false,
          error: 'WordPress REST API namespace "wp/v2" is not available on this endpoint.',
          success: false,
        }
      }

      // 2. Verify authentication and user capabilities
      const meResponse = await this.request({
        method: 'GET',
        operation: 'connection',
        path: '/wp-json/wp/v2/users/me',
        query: { context: 'edit' },
      })
      const me = await this.parseJSON<WordPressUserMe>(meResponse, 'connection')

      const caps = me.capabilities ?? {}
      const canUpload = Boolean(caps.upload_files || caps.manage_options)
      const canDelete = Boolean(
        caps.delete_posts || caps.delete_others_posts || caps.manage_options,
      )

      // 3. Verify media endpoint is accessible
      await this.request({
        method: 'GET',
        operation: 'connection',
        path: '/wp-json/wp/v2/media',
        query: { per_page: 1 },
      })

      const wordpressVersion = wpVersionHeader || 'unknown'

      return {
        canDelete,
        canUpload,
        success: true,
        username: me.username || me.slug || this.username,
        wordpressVersion,
      }
    } catch (error) {
      return {
        canDelete: false,
        canUpload: false,
        error: error instanceof Error ? error.message : 'WordPress connection test failed.',
        success: false,
      }
    }
  }

  /**
   * Updates editable metadata on an existing WordPress media attachment.
   */
  public async updateMedia(
    id: number,
    metadata: WordPressUpdateMediaInput,
  ): Promise<WordPressMediaItem> {
    const response = await this.request({
      body: JSON.stringify(metadata),
      headers: {
        'Content-Type': 'application/json',
      },
      method: 'POST',
      operation: 'update',
      path: `/wp-json/wp/v2/media/${id}`,
    })

    const data = await this.parseJSON<unknown>(response, 'update')
    if (!isMediaItem(data)) {
      throw new WordPressMediaError(
        `WordPress returned an unexpected media payload while updating attachment ${id}.`,
        {
          code: 'INVALID_RESPONSE',
          operation: 'update',
          statusCode: response.status,
        },
      )
    }

    this.logger.debug(`Updated metadata for attachment ${id}`)
    return data
  }

  /**
   * Uploads a binary file (Buffer or ReadableStream) directly to `/wp-json/wp/v2/media`.
   * Never base64-encodes file contents.
   */
  public async uploadMedia(input: WordPressUploadMediaInput): Promise<WordPressMediaItem> {
    const safeFilename = sanitizeFilename(input.filename)
    const mimeType = normalizeMimeType(input.mimeType, safeFilename)

    this.logger.info(`Upload started: ${safeFilename} (${mimeType})`)

    const isStreamBody =
      typeof ReadableStream !== 'undefined' &&
      (input.body instanceof ReadableStream ||
        (typeof input.body === 'function' && !(Buffer.isBuffer(input.body))))

    const headers: Record<string, string> = {
      'Content-Disposition': `attachment; filename="${safeFilename}"`,
      'Content-Type': mimeType,
    }
    if (typeof input.contentLength === 'number' && input.contentLength > 0) {
      headers['Content-Length'] = String(input.contentLength)
    }

    const bodyArg: (() => BodyInit) | BodyInit =
      typeof input.body === 'function'
        ? () => {
            const produced = (input.body as () => Buffer | ReadableStream<Uint8Array>)()
            return Buffer.isBuffer(produced) ? new Uint8Array(produced) : produced
          }
        : Buffer.isBuffer(input.body)
          ? new Uint8Array(input.body)
          : input.body

    const response = await this.request({
      body: bodyArg,
      ...(isStreamBody ? { duplex: 'half' as const } : {}),
      headers,
      method: 'POST',
      operation: 'upload',
      path: '/wp-json/wp/v2/media',
    })

    const data = await this.parseJSON<unknown>(response, 'upload')
    if (!isMediaItem(data)) {
      throw new WordPressUploadError(
        'WordPress returned an unexpected media response payload after upload.',
        {
          code: 'INVALID_RESPONSE',
          statusCode: response.status,
        },
      )
    }

    let item = data
    this.logger.info(`Uploaded attachment ${item.id} (${safeFilename})`)

    const metadataPatch: WordPressUpdateMediaInput = {}
    if (input.altText !== undefined) {
      metadataPatch.alt_text = input.altText
    }
    if (input.caption !== undefined) {
      metadataPatch.caption = input.caption
    }
    if (input.description !== undefined) {
      metadataPatch.description = input.description
    }
    if (input.title !== undefined) {
      metadataPatch.title = input.title
    }

    if (Object.keys(metadataPatch).length > 0) {
      try {
        item = await this.updateMedia(item.id, metadataPatch)
      } catch (err) {
        this.logger.warn(
          `Uploaded attachment ${item.id}, but failed to apply metadata patch: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    return item
  }
}

/**
 * Convenience helper to test a WordPress connection without constructing a full plugin instance.
 */
export async function testWordPressConnection(
  options: WordPressClientOptions,
): Promise<WordPressConnectionTestResult> {
  const client = new WordPressClient(options)
  return client.testConnection()
}
