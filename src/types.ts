import type { Payload, PayloadRequest } from 'payload'

import type { WordPressMediaItem, WordPressMediaSizes } from './wordpress/types.js'

export type LogLevel = 'debug' | 'error' | 'info' | 'warn'

export interface LoggingOptions {
  /**
   * Enable structured plugin logging.
   * @default true
   */
  enabled?: boolean
  /**
   * Minimum log level to emit. Debug logs are disabled by default.
   * @default 'info'
   */
  level?: LogLevel
}

export interface UploadOptions {
  /**
   * Optional allowlist of MIME types (supports wildcards like `'image/*'`).
   * When omitted, any non-empty valid MIME type is allowed (subject to Payload's own restrictions).
   */
  allowedMimeTypes?: string[]
  /**
   * Enable uploading media files to WordPress.
   * @default true
   */
  enabled?: boolean
  /**
   * Maximum number of retry attempts for transient failures (408, 429, 500, 502, 503, 504).
   * @default 2
   */
  retryAttempts?: number
  /**
   * Base delay in milliseconds for exponential backoff retries.
   * @default 300
   */
  retryBaseDelayMs?: number
  /**
   * Request timeout in milliseconds (uses AbortController).
   * @default 30000
   */
  timeout?: number
}

export interface DeleteOptions {
  /**
   * Whether local Payload document deletion should proceed if remote WordPress deletion fails.
   * When false, the error is thrown and local deletion is aborted/rolled back where supported.
   * @default false
   */
  continueOnError?: boolean
  /**
   * Enable deleting the corresponding WordPress attachment when a Payload media doc is deleted.
   * @default true
   */
  enabled?: boolean
  /**
   * Pass `?force=true` to permanently bypass WordPress trash on delete.
   * @default true
   */
  force?: boolean
}

export interface SyncOptions {
  /**
   * Enable WordPress media synchronization features.
   * @default true
   */
  enabled?: boolean
  /**
   * Import WordPress attachments that do not yet exist in Payload during sync.
   * @default true
   */
  importExisting?: boolean
  /**
   * Number of attachments to request per WordPress API page (1-100).
   * @default 50
   */
  perPage?: number
  /**
   * Update existing Payload media records when matching `wordpress.attachmentId` is found.
   * @default true
   */
  updateExisting?: boolean
}

export interface AdminUIOptions {
  /**
   * Optional access check for plugin admin endpoints (`/status`, `/test-connection`, `/sync`).
   * Defaults to requiring an authenticated `req.user`.
   */
  access?: (req: PayloadRequest) => boolean | Promise<boolean>
  /**
   * Register the WordPress Media Storage status widget in the Payload dashboard.
   * @default true
   */
  enabled?: boolean
}

export interface SecurityOptions {
  /**
   * Explicitly allow insecure `http://` WordPress endpoints in production (`NODE_ENV === 'production'`).
   * In non-production environments HTTP is allowed with a warning.
   * @default false
   */
  allowInsecureHttp?: boolean
  /**
   * Block RFC1918 / loopback private IP targets (for strict SSRF hardening).
   * Link-local cloud metadata endpoints (e.g. `169.254.169.254`) are always blocked.
   * @default false
   */
  disallowPrivateIPs?: boolean
}

export interface WordPressMediaPluginOptions {
  /**
   * Admin UI and endpoint options.
   */
  admin?: AdminUIOptions
  /**
   * WordPress Application Password used for server-side HTTP Basic authentication.
   * Never exposed to client-side code or logged.
   */
  applicationPassword?: string
  /**
   * Target Payload upload collection slug.
   * @default 'media'
   */
  collection?: string
  /**
   * Remote deletion behaviour.
   */
  delete?: DeleteOptions
  /**
   * Enable or disable the plugin runtime behaviour.
   * Schema fields remain registered when disabled to preserve migration consistency.
   * @default true
   */
  enabled?: boolean
  /**
   * Base WordPress site URL (e.g. `https://media.example.com`).
   */
  endpoint: string
  /**
   * Logging configuration.
   */
  logging?: LoggingOptions
  /**
   * When true, `/api/<collection>/file/<filename>` proxies the file through Payload and
   * `afterRead` / `adminThumbnail` rewrite `url`, `thumbnailURL`, `wordpress.url`, and
   * `wordpress.sizes.*` to Payload proxy URLs so the upstream WordPress URL is never exposed.
   * @default false
   */
  proxy?: boolean
  /**
   * Security / SSRF validation options.
   */
  security?: SecurityOptions
  /**
   * Synchronization options.
   */
  sync?: SyncOptions
  /**
   * Upload request options.
   */
  upload?: UploadOptions
  /**
   * WordPress username associated with the Application Password.
   */
  username?: string
}

export interface ResolvedWordPressMediaOptions {
  admin: {
    access?: (req: PayloadRequest) => boolean | Promise<boolean>
    enabled: boolean
  }
  applicationPassword: string
  collection: string
  delete: Required<DeleteOptions>
  enabled: boolean
  endpoint: string
  logging: Required<LoggingOptions>
  proxy: boolean
  security: Required<SecurityOptions>
  sync: Required<SyncOptions>
  upload: {
    allowedMimeTypes?: string[]
    enabled: boolean
    retryAttempts: number
    retryBaseDelayMs: number
    timeout: number
  }
  username: string
}

export interface WordPressStoredSizes {
  full?: string
  large?: string
  medium?: string
  mediumLarge?: string
  thumbnail?: string
}

export interface WordPressFieldData {
  altText?: string
  attachmentId: number
  caption?: string
  date?: string
  description?: string
  filename: string
  mimeType: string
  sizes?: WordPressStoredSizes
  slug?: string
  syncedAt?: string
  url: string
}

export interface WordPressConnectionTestResult {
  canDelete: boolean
  canUpload: boolean
  error?: string
  success: boolean
  username?: string
  wordpressVersion?: string
}

export interface SyncWordPressMediaResult {
  errors: Array<{ attachmentId: number; message: string }>
  failed: number
  imported: number
  skipped: number
  total: number
  updated: number
}

export interface SyncWordPressMediaArgs {
  options?: Partial<SyncOptions>
  payload: Payload
}

export interface OrphanedWordPressMediaReport {
  linkedCount: number
  orphaned: WordPressMediaItem[]
  totalPayload: number
  totalWordPress: number
}

export interface StorageFileInput {
  altText?: string
  buffer?: Buffer
  caption?: string
  description?: string
  filename: string
  mimeType: string
  size?: number
  tempFilePath?: string
  title?: string
}

export interface StorageUploadResult {
  attachmentId: number
  filename: string
  filesize?: number
  height?: number
  mimeType: string
  sizes?: WordPressMediaSizes
  url: string
  width?: number
  wordpress: WordPressFieldData
}

export interface StorageReplaceInput extends StorageFileInput {
  previousAttachmentId?: number
}

export interface StorageDeleteResult {
  deleted: boolean
  previous?: WordPressMediaItem
}

export interface WordPressMediaStatus {
  authenticatedUser: string
  collection: string
  deleteEnabled: boolean
  enabled: boolean
  endpoint: string
  lastSync?: {
    completedAt: string
    result: Omit<SyncWordPressMediaResult, 'errors'>
  }
  syncEnabled: boolean
  uploadEnabled: boolean
}
