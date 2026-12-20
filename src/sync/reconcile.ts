import type { CollectionSlug, Payload } from 'payload'

import type { OrphanedWordPressMediaReport } from '../types.js'
import type { WordPressClient } from '../wordpress/client.js'
import type { WordPressMediaItem } from '../wordpress/types.js'

import { DEFAULT_COLLECTION_SLUG, DEFAULT_SYNC_PER_PAGE } from '../constants.js'
import { getRuntime } from '../runtime.js'
import { WordPressSyncError } from '../wordpress/errors.js'

export interface FindOrphanedWordPressMediaArgs {
  client?: WordPressClient
  collection?: string
  payload: Payload
  perPage?: number
}

/**
 * Generates a read-only report of WordPress attachments that are not referenced
 * by any document in the target Payload Media collection.
 *
 * This function never deletes orphaned attachments automatically.
 */
export async function findOrphanedWordPressMedia({
  client: providedClient,
  collection: providedCollection,
  payload,
  perPage = DEFAULT_SYNC_PER_PAGE,
}: FindOrphanedWordPressMediaArgs): Promise<OrphanedWordPressMediaReport> {
  const runtime = getRuntime(payload)
  const client = providedClient ?? runtime?.client
  const collection = providedCollection ?? runtime?.options.collection ?? DEFAULT_COLLECTION_SLUG

  if (!client) {
    throw new WordPressSyncError(
      'No WordPressClient available. Initialize the plugin or pass a client explicitly.',
      { code: 'PLUGIN_NOT_INITIALIZED' },
    )
  }

  // 1. Collect all referenced WordPress attachment IDs in Payload
  const referencedIds = new Set<number>()
  let payloadPage = 1
  let hasNextPayloadPage = true
  let totalPayload = 0

  while (hasNextPayloadPage) {
    const result = await payload.find({
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
      collection: collection as CollectionSlug,
      depth: 0,
      limit: 200,
      overrideAccess: true,
      page: payloadPage,
    })

    if (payloadPage === 1) {
      totalPayload = result.totalDocs
    }

    for (const doc of result.docs) {
      const wp = (doc as unknown as Record<string, unknown>).wordpress as
        | { attachmentId?: number }
        | undefined
      if (typeof wp?.attachmentId === 'number') {
        referencedIds.add(wp.attachmentId)
      }
    }

    hasNextPayloadPage = result.hasNextPage
    payloadPage += 1
  }

  // 2. Paginate through WordPress Media Library and find unreferenced attachments
  const orphaned: WordPressMediaItem[] = []
  let totalWordPress = 0
  let linkedCount = 0
  let wpPage = 1
  let wpTotalPages = 1

  do {
    const listing = await client.listMedia({
      order: 'asc',
      orderby: 'id',
      page: wpPage,
      perPage,
    })

    if (wpPage === 1) {
      totalWordPress = listing.total
      wpTotalPages = listing.totalPages
    }

    for (const item of listing.items) {
      if (referencedIds.has(item.id)) {
        linkedCount += 1
      } else {
        orphaned.push(item)
      }
    }

    if (listing.items.length === 0) {
      break
    }

    wpPage += 1
  } while (wpPage <= wpTotalPages)

  runtime?.logger.info(
    `Orphan report complete: totalWP=${totalWordPress}, totalPayload=${totalPayload}, linked=${linkedCount}, orphaned=${orphaned.length}`,
  )

  return {
    linkedCount,
    orphaned,
    totalPayload,
    totalWordPress,
  }
}
