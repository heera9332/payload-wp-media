export const PLUGIN_NAME = 'Payload WordPress Media'
export const LOG_PREFIX = `[${PLUGIN_NAME}]`
export const ADAPTER_NAME = 'wordpress'

export const DEFAULT_COLLECTION_SLUG = 'media'
export const DEFAULT_FIELD_NAME = 'wordpress'
export const DEFAULT_UPLOAD_TIMEOUT_MS = 30_000
export const DEFAULT_RETRY_ATTEMPTS = 2
export const DEFAULT_RETRY_BASE_DELAY_MS = 300
export const DEFAULT_RETRY_MAX_DELAY_MS = 5_000
export const DEFAULT_SYNC_PER_PAGE = 50
export const MAX_SYNC_PER_PAGE = 100

export const RETRYABLE_STATUS_CODES: ReadonlySet<number> = new Set([
  408, 429, 500, 502, 503, 504,
])

export const NON_RETRYABLE_STATUS_CODES: ReadonlySet<number> = new Set([
  400, 401, 403, 404, 405, 409, 413, 415, 422,
])

export const SKIP_WP_CONTEXT_KEY = 'skipWordPressMedia'

export const API_ROUTES = {
  status: '/wordpress-media/status',
  sync: '/wordpress-media/sync',
  testConnection: '/wordpress-media/test-connection',
} as const

export const BLOCKED_METADATA_HOSTNAMES: ReadonlySet<string> = new Set([
  '169.254.169.254',
  'metadata.goog',
  'metadata.google.internal',
])
