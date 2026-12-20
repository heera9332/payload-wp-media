import type { StorageReplaceInput, StorageUploadResult } from '../types.js'
import type { PluginLogger } from '../utils/logger.js'
import type { WordPressClient } from '../wordpress/client.js'

import { uploadToWordPress } from './upload.js'

export interface ReplaceInWordPressOptions {
  allowedMimeTypes?: string[]
  client: WordPressClient
  deletePrevious?: boolean
  file: StorageReplaceInput
  forceDelete?: boolean
  logger?: PluginLogger
}

/**
 * Replaces an existing WordPress media attachment with a new binary file.
 *
 * **WordPress REST API Limitation**: Standard `/wp-json/wp/v2/media/{id}` only updates
 * attachment metadata and cannot replace the underlying binary file in-place.
 *
 * Safe fallback strategy:
 * 1. Upload the new file first (so failure never destroys the existing attachment).
 * 2. Preserve/apply provided metadata (`altText`, `caption`, `description`, `title`) onto the new attachment.
 * 3. Delete the previous WordPress attachment (when `deletePrevious` is true) to avoid leaving orphans.
 *    If deleting the previous attachment fails, log a warning with its ID and return the new upload result.
 */
export async function replaceInWordPress({
  allowedMimeTypes,
  client,
  deletePrevious = true,
  file,
  forceDelete = true,
  logger,
}: ReplaceInWordPressOptions): Promise<StorageUploadResult> {
  const previousAttachmentId = file.previousAttachmentId

  let altText = file.altText
  let caption = file.caption
  let description = file.description
  let title = file.title

  // Preserve metadata from existing attachment if the caller did not specify overrides
  if (
    previousAttachmentId &&
    (altText === undefined || caption === undefined || description === undefined || title === undefined)
  ) {
    try {
      const existing = await client.getMedia(previousAttachmentId)
      altText ??= existing.alt_text
      caption ??= existing.caption?.raw
      description ??= existing.description?.raw
      title ??= existing.title?.raw
    } catch (err) {
      logger?.warn(
        `Could not read previous WordPress attachment ${previousAttachmentId} metadata before replace: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const uploaded = await uploadToWordPress({
    allowedMimeTypes,
    client,
    file: {
      ...file,
      altText,
      caption,
      description,
      title,
    },
  })

  if (
    deletePrevious &&
    typeof previousAttachmentId === 'number' &&
    previousAttachmentId > 0 &&
    previousAttachmentId !== uploaded.attachmentId
  ) {
    try {
      await client.deleteMedia(previousAttachmentId, { force: forceDelete })
      logger?.info(
        `Replaced WordPress attachment ${previousAttachmentId} with ${uploaded.attachmentId}`,
      )
    } catch (err) {
      logger?.warn(
        `Uploaded replacement attachment ${uploaded.attachmentId}, but failed to delete previous attachment ${previousAttachmentId} (may be orphaned): ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  return uploaded
}
