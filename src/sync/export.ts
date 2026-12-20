import type { CollectionSlug, Payload } from 'payload'

import type { StorageFileInput, StorageUploadResult } from '../types.js'

import { DEFAULT_COLLECTION_SLUG, SKIP_WP_CONTEXT_KEY } from '../constants.js'
import { getRuntime } from '../runtime.js'
import { WordPressSyncError } from '../wordpress/errors.js'

export interface ExportMediaToWordPressArgs {
  collection?: string
  docId: number | string
  file: StorageFileInput
  payload: Payload
}

/**
 * Uploads an existing Payload media document's file to WordPress and links the returned
 * WordPress metadata back onto the Payload record without re-triggering upload hooks.
 */
export async function exportMediaToWordPress({
  collection,
  docId,
  file,
  payload,
}: ExportMediaToWordPressArgs): Promise<StorageUploadResult> {
  const runtime = getRuntime(payload)
  if (!runtime) {
    throw new WordPressSyncError(
      'WordPress Media plugin runtime is not initialized on this Payload instance.',
      { code: 'PLUGIN_NOT_INITIALIZED' },
    )
  }

  const targetCollection = collection ?? runtime.options.collection ?? DEFAULT_COLLECTION_SLUG
  const uploaded = await runtime.adapter.upload(file)

  await payload.update({
    id: docId,
    // Required when consuming projects augment Payload's CollectionSlug union via payload-types.ts
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    collection: targetCollection as CollectionSlug,
    context: { [SKIP_WP_CONTEXT_KEY]: true },
    data: {
      filename: uploaded.filename,
      ...(uploaded.filesize !== undefined ? { filesize: uploaded.filesize } : {}),
      ...(uploaded.height !== undefined ? { height: uploaded.height } : {}),
      mimeType: uploaded.mimeType,
      url: uploaded.url,
      ...(uploaded.width !== undefined ? { width: uploaded.width } : {}),
      wordpress: uploaded.wordpress,
    } as Record<string, unknown>,
    overrideAccess: true,
  })

  runtime.logger.info(
    `Exported Payload media document ${String(docId)} to WordPress attachment ${uploaded.attachmentId}`,
  )

  return uploaded
}
