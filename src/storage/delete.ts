import type { StorageDeleteResult } from '../types.js'
import type { PluginLogger } from '../utils/logger.js'
import type { WordPressClient } from '../wordpress/client.js'

import { WordPressDeleteError } from '../wordpress/errors.js'

export interface DeleteFromWordPressOptions {
  attachmentId: number
  client: WordPressClient
  continueOnError?: boolean
  force?: boolean
  logger?: PluginLogger
}

/**
 * Deletes a WordPress media attachment.
 * Never silently pretends deletion succeeded unless `continueOnError` is explicitly enabled,
 * in which case the failure is logged as an error and `{ deleted: false }` is returned.
 */
export async function deleteFromWordPress({
  attachmentId,
  client,
  continueOnError = false,
  force = true,
  logger,
}: DeleteFromWordPressOptions): Promise<StorageDeleteResult> {
  if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
    const err = new WordPressDeleteError(
      `Invalid WordPress attachment ID for delete: ${String(attachmentId)}.`,
      { code: 'INVALID_ATTACHMENT_ID' },
    )
    if (continueOnError) {
      logger?.error(err.message)
      return { deleted: false }
    }
    throw err
  }

  try {
    const result = await client.deleteMedia(attachmentId, { force })
    return {
      deleted: result.deleted,
      previous: result.previous,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger?.error(`Failed to delete WordPress attachment ${attachmentId}: ${message}`)

    if (continueOnError) {
      return { deleted: false }
    }

    if (error instanceof WordPressDeleteError) {
      throw error
    }

    throw new WordPressDeleteError(
      `Failed to delete WordPress attachment ${attachmentId}: ${message}`,
      {
        cause: error,
        statusCode:
          error && typeof error === 'object' && 'statusCode' in error
            ? (error as { statusCode?: number }).statusCode
            : undefined,
      },
    )
  }
}
