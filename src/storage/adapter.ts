import type { Payload } from 'payload'

import type {
  ResolvedWordPressMediaOptions,
  StorageDeleteResult,
  StorageFileInput,
  StorageReplaceInput,
  StorageUploadResult,
  SyncOptions,
  SyncWordPressMediaResult,
} from '../types.js'
import type { PluginLogger } from '../utils/logger.js'
import type { WordPressClient } from '../wordpress/client.js'
import type { WordPressMediaItem, WordPressUpdateMediaInput } from '../wordpress/types.js'

import { deleteFromWordPress } from './delete.js'
import { replaceInWordPress } from './replace.js'
import { uploadToWordPress } from './upload.js'
import { getURL, type MediaWithWordPress } from './url.js'

/**
 * Provider-agnostic media storage adapter contract so future backends
 * (S3, Cloudflare R2, Azure Blob, etc.) can implement the same interface.
 */
export interface MediaStorageAdapter {
  delete(attachmentId: number): Promise<StorageDeleteResult>
  getURL(media: MediaWithWordPress | null | undefined): null | string
  readonly name: string
  replace(file: StorageReplaceInput): Promise<StorageUploadResult>
  sync(payload: Payload, options?: Partial<SyncOptions>): Promise<SyncWordPressMediaResult>
  updateMetadata(attachmentId: number, metadata: WordPressUpdateMediaInput): Promise<WordPressMediaItem>
  upload(file: StorageFileInput): Promise<StorageUploadResult>
}

export interface WordPressStorageAdapterOptions {
  client: WordPressClient
  logger: PluginLogger
  options: ResolvedWordPressMediaOptions
  syncHandler?: (payload: Payload, options?: Partial<SyncOptions>) => Promise<SyncWordPressMediaResult>
}

/**
 * WordPress REST API implementation of `MediaStorageAdapter`.
 */
export class WordPressStorageAdapter implements MediaStorageAdapter {
  private readonly client: WordPressClient

  private readonly logger: PluginLogger
  private readonly options: ResolvedWordPressMediaOptions
  private readonly syncHandler?: (
    payload: Payload,
    options?: Partial<SyncOptions>,
  ) => Promise<SyncWordPressMediaResult>
  public readonly name = 'wordpress'

  constructor({ client, logger, options, syncHandler }: WordPressStorageAdapterOptions) {
    this.client = client
    this.logger = logger
    this.options = options
    this.syncHandler = syncHandler
  }

  public async delete(attachmentId: number): Promise<StorageDeleteResult> {
    return deleteFromWordPress({
      attachmentId,
      client: this.client,
      continueOnError: this.options.delete.continueOnError,
      force: this.options.delete.force,
      logger: this.logger,
    })
  }

  public getClient(): WordPressClient {
    return this.client
  }

  public getURL(media: MediaWithWordPress | null | undefined): null | string {
    return getURL(media)
  }

  public async replace(file: StorageReplaceInput): Promise<StorageUploadResult> {
    return replaceInWordPress({
      allowedMimeTypes: this.options.upload.allowedMimeTypes,
      client: this.client,
      deletePrevious: this.options.delete.enabled,
      file,
      forceDelete: this.options.delete.force,
      logger: this.logger,
    })
  }

  public async sync(
    payload: Payload,
    options?: Partial<SyncOptions>,
  ): Promise<SyncWordPressMediaResult> {
    if (!this.syncHandler) {
      throw new Error('No sync handler has been configured for this WordPressStorageAdapter.')
    }
    return this.syncHandler(payload, options)
  }

  public async updateMetadata(
    attachmentId: number,
    metadata: WordPressUpdateMediaInput,
  ): Promise<WordPressMediaItem> {
    return this.client.updateMedia(attachmentId, metadata)
  }

  public async upload(file: StorageFileInput): Promise<StorageUploadResult> {
    return uploadToWordPress({
      allowedMimeTypes: this.options.upload.allowedMimeTypes,
      client: this.client,
      file,
    })
  }
}
