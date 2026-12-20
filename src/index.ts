export { createWordPressMediaField, hasWordPressField } from './collections/media.js'

export {
  ADAPTER_NAME,
  API_ROUTES,
  DEFAULT_COLLECTION_SLUG,
  DEFAULT_FIELD_NAME,
  DEFAULT_RETRY_ATTEMPTS,
  DEFAULT_SYNC_PER_PAGE,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  RETRYABLE_STATUS_CODES,
} from './constants.js'

export { wordpressMedia } from './plugin.js'

export { getRuntime } from './runtime.js'

export {
  type MediaStorageAdapter,
  WordPressStorageAdapter,
  type WordPressStorageAdapterOptions,
} from './storage/adapter.js'
export { deleteFromWordPress, type DeleteFromWordPressOptions } from './storage/delete.js'
export { replaceInWordPress, type ReplaceInWordPressOptions } from './storage/replace.js'
export { uploadToWordPress, type UploadToWordPressOptions } from './storage/upload.js'
export {
  buildProxyURL,
  type BuildProxyURLArgs,
  getThumbnailURL,
  getURL,
  type MediaWithWordPress,
} from './storage/url.js'

export { exportMediaToWordPress, type ExportMediaToWordPressArgs } from './sync/export.js'
export {
  type SyncWithClientArgs,
  syncWordPressMedia,
  syncWordPressMediaWithClient,
} from './sync/import.js'
export {
  findOrphanedWordPressMedia,
  type FindOrphanedWordPressMediaArgs,
} from './sync/reconcile.js'

export type {
  AdminUIOptions,
  DeleteOptions,
  LoggingOptions,
  LogLevel,
  OrphanedWordPressMediaReport,
  ResolvedWordPressMediaOptions,
  SecurityOptions,
  StorageDeleteResult,
  StorageFileInput,
  StorageReplaceInput,
  StorageUploadResult,
  SyncOptions,
  SyncWordPressMediaArgs,
  SyncWordPressMediaResult,
  UploadOptions,
  WordPressConnectionTestResult,
  WordPressFieldData,
  WordPressMediaPluginOptions,
  WordPressMediaStatus,
  WordPressStoredSizes,
} from './types.js'
export { createLogger, type PluginLogger, redactSecrets } from './utils/logger.js'
export { isValidMimeType, matchesMimeAllowList, normalizeMimeType } from './utils/mime.js'

export {
  sanitizeFilename,
  validateAndResolveOptions,
  validateEndpointURL,
  validateMimeType,
} from './utils/validation.js'
export { createBasicAuthHeader, type WordPressAuthCredentials } from './wordpress/auth.js'
export {
  testWordPressConnection,
  WordPressClient,
  type WordPressClientOptions,
} from './wordpress/client.js'
export {
  WordPressAuthenticationError,
  WordPressConnectionError,
  WordPressDeleteError,
  type WordPressErrorDetails,
  WordPressMediaError,
  type WordPressOperation,
  WordPressSyncError,
  WordPressUploadError,
} from './wordpress/errors.js'

export {
  extractFilenameFromMediaItem,
  extractRenderedText,
  mapWordPressMediaToFieldData,
  mapWordPressMediaToPayloadDocument,
  mapWordPressSizes,
} from './wordpress/media.js'
export type {
  WordPressApiIndex,
  WordPressDeleteResponse,
  WordPressErrorPayload,
  WordPressListMediaOptions,
  WordPressListMediaResult,
  WordPressMediaDetails,
  WordPressMediaItem,
  WordPressMediaSize,
  WordPressMediaSizes,
  WordPressRenderedField,
  WordPressUpdateMediaInput,
  WordPressUploadMediaInput,
  WordPressUserMe,
} from './wordpress/types.js'
