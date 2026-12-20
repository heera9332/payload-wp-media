import type { CollectionSlug, Payload } from 'payload'

import type {
  SyncOptions,
  SyncWordPressMediaArgs,
  SyncWordPressMediaResult,
} from '../types.js'
import type { PluginLogger } from '../utils/logger.js'
import type { WordPressClient } from '../wordpress/client.js'

import { DEFAULT_COLLECTION_SLUG, DEFAULT_SYNC_PER_PAGE, SKIP_WP_CONTEXT_KEY } from '../constants.js'
import { getRuntime } from '../runtime.js'
import { WordPressSyncError } from '../wordpress/errors.js'
import { mapWordPressMediaToPayloadDocument } from '../wordpress/media.js'

export interface SyncWithClientArgs {
  client: WordPressClient
  collection?: string
  logger?: PluginLogger
  options?: Partial<SyncOptions>
  payload: Payload
}

/**
 * Paginates through `/wp-json/wp/v2/media` and idempotently imports or updates
 * Payload media documents keyed by `wordpress.attachmentId`.
 * Running this multiple times never creates duplicate records.
 */
export async function syncWordPressMediaWithClient({
  client,
  collection = DEFAULT_COLLECTION_SLUG,
  logger,
  options = {},
  payload,
}: SyncWithClientArgs): Promise<SyncWordPressMediaResult> {
  const importExisting = options.importExisting ?? true
  const updateExisting = options.updateExisting ?? true
  const perPage = options.perPage ?? DEFAULT_SYNC_PER_PAGE

  const result: SyncWordPressMediaResult = {
    errors: [],
    failed: 0,
    imported: 0,
    skipped: 0,
    total: 0,
    updated: 0,
  }

  logger?.info(`Sync started for collection "${collection}" (perPage=${perPage})`)

  let page = 1
  let totalPages = 1

  do {
    let listing
    try {
      listing = await client.listMedia({
        order: 'asc',
        orderby: 'id',
        page,
        perPage,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger?.error(`Sync failed while fetching WordPress media page ${page}: ${message}`)
      throw new WordPressSyncError(
        `Failed to fetch WordPress media page ${page}: ${message}`,
        {
          cause: error,
          statusCode:
            error && typeof error === 'object' && 'statusCode' in error
              ? (error as { statusCode?: number }).statusCode
              : undefined,
        },
      )
    }

    if (page === 1) {
      result.total = listing.total
      totalPages = listing.totalPages
    }

    if (listing.items.length === 0) {
      break
    }

    // Batch-lookup existing Payload documents matching this page's attachment IDs
    const pageIds = listing.items.map((item) => item.id)
    const existingByAttachmentId = new Map<number, { id: number | string }>()

    const existingDocs = await payload.find({
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
      collection: collection as CollectionSlug,
      depth: 0,
      limit: Math.max(pageIds.length, perPage),
      overrideAccess: true,
      where: {
        'wordpress.attachmentId': {
          in: pageIds,
        },
      },
    })

    for (const doc of existingDocs.docs) {
      const wp = (doc as unknown as Record<string, unknown>).wordpress as
        | { attachmentId?: number }
        | undefined
      if (typeof wp?.attachmentId === 'number') {
        existingByAttachmentId.set(wp.attachmentId, {
          id: (doc as { id: number | string }).id,
        })
      }
    }

    for (const item of listing.items) {
      try {
        const mapped = mapWordPressMediaToPayloadDocument(item)
        const existing = existingByAttachmentId.get(item.id)

        if (existing) {
          if (!updateExisting) {
            result.skipped += 1
            continue
          }

          await payload.update({
            id: existing.id,
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            collection: collection as CollectionSlug,
            context: { [SKIP_WP_CONTEXT_KEY]: true },
            data: mapped,
            overrideAccess: true,
          })
          result.updated += 1
        } else {
          if (!importExisting) {
            result.skipped += 1
            continue
          }

          // Ensure filename collision with an unrelated existing doc never breaks sync
          const existingByFilename = await payload.find({
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            collection: collection as CollectionSlug,
            depth: 0,
            limit: 1,
            overrideAccess: true,
            where: {
              filename: {
                equals: mapped.filename,
              },
            },
          })

          if (existingByFilename.docs.length > 0) {
            const filenameMatch = existingByFilename.docs[0] as unknown as Record<string, unknown>
            const existingWp = filenameMatch.wordpress as { attachmentId?: number } | undefined
            if (existingWp?.attachmentId === item.id) {
              if (updateExisting) {
                await payload.update({
                  id: filenameMatch.id as number | string,
                  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
                  collection: collection as CollectionSlug,
                  context: { [SKIP_WP_CONTEXT_KEY]: true },
                  data: mapped,
                  overrideAccess: true,
                })
                result.updated += 1
              } else {
                result.skipped += 1
              }
              continue
            }

            // Disambiguate colliding filename using the unique WordPress attachment ID
            const rawName = String(mapped.filename)
            const dotIndex = rawName.lastIndexOf('.')
            mapped.filename =
              dotIndex > 0
                ? `${rawName.slice(0, dotIndex)}-${item.id}${rawName.slice(dotIndex)}`
                : `${rawName}-${item.id}`
          }

          await payload.create({
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            collection: collection as CollectionSlug,
            context: { [SKIP_WP_CONTEXT_KEY]: true },
            data: mapped,
            overrideAccess: true,
          })
          result.imported += 1
        }
      } catch (error) {
        result.failed += 1
        const message = error instanceof Error ? error.message : String(error)
        result.errors.push({
          attachmentId: item.id,
          message,
        })
        logger?.error(`Failed to sync WordPress attachment ${item.id}: ${message}`)
      }
    }

    page += 1
  } while (page <= totalPages)

  logger?.info(
    `Sync completed: imported=${result.imported}, updated=${result.updated}, skipped=${result.skipped}, failed=${result.failed}`,
  )

  return result
}

/**
 * Public synchronization helper using the active plugin runtime attached to the Payload instance.
 */
export async function syncWordPressMedia({
  options,
  payload,
}: SyncWordPressMediaArgs): Promise<SyncWordPressMediaResult> {
  const runtime = getRuntime(payload)
  if (!runtime) {
    throw new WordPressSyncError(
      'WordPress Media plugin runtime is not initialized on this Payload instance.',
      { code: 'PLUGIN_NOT_INITIALIZED' },
    )
  }

  const mergedOptions: Partial<SyncOptions> = {
    importExisting: runtime.options.sync.importExisting,
    perPage: runtime.options.sync.perPage,
    updateExisting: runtime.options.sync.updateExisting,
    ...options,
  }

  const result = await syncWordPressMediaWithClient({
    client: runtime.client,
    collection: runtime.options.collection,
    logger: runtime.logger,
    options: mergedOptions,
    payload,
  })

  runtime.lastSync = {
    completedAt: new Date().toISOString(),
    result: {
      failed: result.failed,
      imported: result.imported,
      skipped: result.skipped,
      total: result.total,
      updated: result.updated,
    },
  }

  return result
}
