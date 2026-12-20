import fs from 'fs'
import { Readable } from 'stream'

import type { StorageFileInput, StorageUploadResult } from '../types.js'
import type { WordPressClient } from '../wordpress/client.js'

import { normalizeMimeType } from '../utils/mime.js'
import { sanitizeFilename, validateMimeType } from '../utils/validation.js'
import { WordPressUploadError } from '../wordpress/errors.js'
import { mapWordPressMediaToFieldData } from '../wordpress/media.js'

export interface UploadToWordPressOptions {
  allowedMimeTypes?: string[]
  client: WordPressClient
  file: StorageFileInput
}

function createBodyProducer(
  file: StorageFileInput,
): { body: (() => ReadableStream<Uint8Array>) | Buffer; contentLength?: number } {
  if (file.tempFilePath) {
    let size = file.size
    if (size === undefined) {
      try {
        size = fs.statSync(file.tempFilePath).size
      } catch {
        size = undefined
      }
    }

    const tempPath = file.tempFilePath
    return {
      // Factory opens a fresh stream on each retry attempt to avoid buffering large files in memory
      body: () =>
        Readable.toWeb(fs.createReadStream(tempPath)) as unknown as ReadableStream<Uint8Array>,
      contentLength: size,
    }
  }

  if (file.buffer && Buffer.isBuffer(file.buffer)) {
    return {
      body: file.buffer,
      contentLength: file.buffer.byteLength,
    }
  }

  throw new WordPressUploadError(
    `Cannot upload "${file.filename}": neither a file buffer nor a tempFilePath was provided.`,
    { code: 'MISSING_FILE_DATA' },
  )
}

/**
 * Validates and uploads a file directly to WordPress via `WordPressClient`.
 */
export async function uploadToWordPress({
  allowedMimeTypes,
  client,
  file,
}: UploadToWordPressOptions): Promise<StorageUploadResult> {
  const safeFilename = sanitizeFilename(file.filename)
  const mimeType = normalizeMimeType(file.mimeType, safeFilename)

  validateMimeType(mimeType, allowedMimeTypes)

  const { body, contentLength } = createBodyProducer(file)

  const item = await client.uploadMedia({
    altText: file.altText,
    body,
    caption: file.caption,
    contentLength,
    description: file.description,
    filename: safeFilename,
    mimeType,
    title: file.title,
  })

  const wordpress = mapWordPressMediaToFieldData(item)

  return {
    attachmentId: item.id,
    filename: wordpress.filename,
    filesize:
      typeof item.media_details?.filesize === 'number'
        ? item.media_details.filesize
        : contentLength,
    height:
      typeof item.media_details?.height === 'number' ? item.media_details.height : undefined,
    mimeType: wordpress.mimeType,
    sizes: item.media_details?.sizes,
    url: item.source_url,
    width: typeof item.media_details?.width === 'number' ? item.media_details.width : undefined,
    wordpress,
  }
}
