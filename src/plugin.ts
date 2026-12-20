import type {
  AllowList,
  CollectionAfterDeleteHook,
  CollectionAfterReadHook,
  CollectionBeforeChangeHook,
  CollectionBeforeOperationHook,
  CollectionConfig,
  CollectionSlug,
  Config,
  Plugin,
  UploadConfig,
} from 'payload'

import path from 'path'
import { fileURLToPath } from 'url'

import type {
  WordPressFieldData,
  WordPressMediaPluginOptions,
  WordPressStoredSizes,
} from './types.js'
import type { WordPressUpdateMediaInput } from './wordpress/types.js'

import { createWordPressMediaField, hasWordPressField } from './collections/media.js'
import { ADAPTER_NAME, DEFAULT_FIELD_NAME, SKIP_WP_CONTEXT_KEY } from './constants.js'
import { createWordPressMediaEndpoints } from './endpoints/handlers.js'
import { registerRuntime } from './runtime.js'
import { WordPressStorageAdapter } from './storage/adapter.js'
import { buildProxyURL, getThumbnailURL } from './storage/url.js'
import { syncWordPressMedia } from './sync/import.js'
import { createLogger } from './utils/logger.js'
import { normalizeMimeType } from './utils/mime.js'
import { validateAndResolveOptions, validateEndpointURL } from './utils/validation.js'
import { WordPressClient } from './wordpress/client.js'
import { WordPressMediaError } from './wordpress/errors.js'

function pickMetadataString(
  data: Record<string, unknown>,
  wpKey: 'altText' | 'caption' | 'description',
  topLevelKey: string,
): string | undefined {
  const wp = data[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined
  if (typeof wp?.[wpKey] === 'string') {
    return wp[wpKey]
  }
  if (typeof data[topLevelKey] === 'string') {
    return data[topLevelKey]
  }
  return undefined
}

function buildUploadDataPatch(uploaded: {
  filename: string
  filesize?: number
  height?: number
  mimeType: string
  url: string
  width?: number
  wordpress: WordPressFieldData
}): Record<string, unknown> {
  return {
    filename: uploaded.filename,
    mimeType: uploaded.mimeType,
    url: uploaded.url,
    ...(uploaded.filesize !== undefined ? { filesize: uploaded.filesize } : {}),
    ...(uploaded.height !== undefined ? { height: uploaded.height } : {}),
    ...(uploaded.width !== undefined ? { width: uploaded.width } : {}),
    [DEFAULT_FIELD_NAME]: uploaded.wordpress,
  }
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function buildEndpointAllowListEntry(endpoint: string): AllowList[number] | null {
  try {
    const parsed = new URL(endpoint)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    return {
      hostname: parsed.hostname,
      protocol: parsed.protocol === 'https:' ? 'https' : 'http',
      ...(parsed.port ? { port: parsed.port } : {}),
    }
  } catch {
    return null
  }
}

function mergeSkipSafeFetch(
  existing: UploadConfig['skipSafeFetch'],
  endpoint: string,
): UploadConfig['skipSafeFetch'] {
  if (existing === true) {
    return true
  }
  const entry = buildEndpointAllowListEntry(endpoint)
  if (!entry) {
    return existing
  }
  const list = Array.isArray(existing) ? [...existing] : []
  const alreadyPresent = list.some(
    (item) =>
      item.hostname === entry.hostname &&
      item.protocol === entry.protocol &&
      (item.port ?? '') === (entry.port ?? ''),
  )
  if (!alreadyPresent) {
    list.push(entry)
  }
  return list
}

interface ParsedUploadEditsQuery {
  crop?: unknown
  focalPoint?: { x?: number; y?: number }
  heightInPixels?: unknown
  widthInPixels?: unknown
}

function getUploadEditsFromRequest(
  query: Record<string, unknown> | undefined,
): null | ParsedUploadEditsQuery {
  const raw = query?.uploadEdits
  if (!raw || typeof raw !== 'object') {
    return null
  }
  return raw as ParsedUploadEditsQuery
}

const VALID_SIZE_KEYS: ReadonlySet<keyof WordPressStoredSizes> = new Set([
  'full',
  'large',
  'medium',
  'mediumLarge',
  'thumbnail',
])

function isValidSizeKey(value: string): value is keyof WordPressStoredSizes {
  return VALID_SIZE_KEYS.has(value as keyof WordPressStoredSizes)
}

function rewriteWordPressUrlsToProxy(
  wp: Partial<WordPressFieldData>,
  args: { apiRoute?: string; collection: string; filename: string; serverURL?: string },
): Partial<WordPressFieldData> {
  const proxyBase = buildProxyURL(args)
  let sizes: undefined | WordPressStoredSizes
  if (wp.sizes && typeof wp.sizes === 'object') {
    const mapped: WordPressStoredSizes = {}
    for (const [key, value] of Object.entries(wp.sizes)) {
      if (isValidSizeKey(key) && typeof value === 'string' && value.trim()) {
        mapped[key] = buildProxyURL({ ...args, size: key })
      }
    }
    if (Object.keys(mapped).length > 0) {
      sizes = mapped
    }
  }
  return {
    ...wp,
    ...(sizes ? { sizes } : {}),
    url: proxyBase,
  }
}

function hasSameOrigin(urlA: string, urlB: string): boolean {
  try {
    return new URL(urlA).origin === new URL(urlB).origin
  } catch {
    return false
  }
}

/**
 * Payload CMS 3.x plugin that uses the WordPress Media Library (via WordPress REST API)
 * as the external media storage backend for a Payload upload collection.
 */
export const wordpressMedia =
  (pluginOptions: WordPressMediaPluginOptions): Plugin =>
  (config: Config): Config => {
    const { options, warnings } = validateAndResolveOptions(pluginOptions)
    const logger = createLogger(options.logging, [options.applicationPassword])

    for (const warning of warnings) {
      logger.warn(warning)
    }

    const incomingCollections = config.collections ?? []
    const targetExists = incomingCollections.some((c) => c.slug === options.collection)

    if (!targetExists && options.enabled) {
      throw new WordPressMediaError(
        `Target collection "${options.collection}" was not found in Payload config. Ensure the collection exists before applying wordpressMedia().`,
        {
          code: 'COLLECTION_NOT_FOUND',
          operation: 'config',
        },
      )
    }

    // Always attach schema fields even when disabled to preserve DB migration consistency
    const collections: CollectionConfig[] = incomingCollections.map((collection) => {
      if (collection.slug !== options.collection) {
        return collection
      }

      if (!collection.upload) {
        if (options.enabled) {
          throw new WordPressMediaError(
            `Collection "${options.collection}" must have upload enabled to use wordpressMedia().`,
            {
              code: 'COLLECTION_NOT_UPLOAD',
              operation: 'config',
            },
          )
        }
        return collection
      }

      const existingFields = collection.fields ?? []
      const fields = hasWordPressField(existingFields, DEFAULT_FIELD_NAME)
        ? existingFields
        : [...existingFields, createWordPressMediaField(DEFAULT_FIELD_NAME)]

      if (!options.enabled) {
        return {
          ...collection,
          fields,
        }
      }

      const client = new WordPressClient({
        applicationPassword: options.applicationPassword,
        endpoint: options.endpoint,
        logger,
        logging: options.logging,
        retryAttempts: options.upload.retryAttempts,
        retryBaseDelayMs: options.upload.retryBaseDelayMs,
        security: options.security,
        timeout: options.upload.timeout,
        username: options.username,
      })

      const adapter = new WordPressStorageAdapter({
        client,
        logger,
        options,
        syncHandler: (payload, syncOpts) => syncWordPressMedia({ options: syncOpts, payload }),
      })

      const beforeOperationHook: CollectionBeforeOperationHook = async ({ args, operation, req }) => {
        if (operation !== 'update' || !options.upload.enabled || req.file) {
          return args
        }

        const updateArgs = args as { data?: Record<string, unknown>; id?: number | string; overrideAccess?: boolean }
        if (updateArgs.id === undefined || updateArgs.id === null) {
          return args
        }

        const edits = getUploadEditsFromRequest(req.query as Record<string, unknown> | undefined)
        const hasCropOrResize = Boolean(edits?.crop || edits?.heightInPixels || edits?.widthInPixels)
        const hasFocalPointParam = Boolean(
          edits?.focalPoint &&
            edits.focalPoint.x !== undefined &&
            edits.focalPoint.y !== undefined,
        )

        if (!hasCropOrResize && !hasFocalPointParam) {
          return args
        }

        // Load existing doc so we can fetch its original bytes directly from WordPress
        // (avoids Payload's generateFileData falling back to a local /api/... URL when serverURL is empty,
        // which Payload's safeFetch rejects on localhost).
        let existingDoc: null | Record<string, unknown> = null
        try {
          existingDoc = (await req.payload.findByID({
            id: updateArgs.id,
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            collection: options.collection as CollectionSlug,
            context: { [SKIP_WP_CONTEXT_KEY]: true },
            depth: 0,
            overrideAccess: Boolean(updateArgs.overrideAccess),
            req,
            user: req.user,
          })) as unknown as Record<string, unknown>
        } catch {
          return args
        }

        if (!existingDoc) {
          return args
        }

        // Skip downloading the image if the only edit param is an unchanged focal point
        if (!hasCropOrResize && hasFocalPointParam && edits?.focalPoint) {
          const nextX = Number(edits.focalPoint.x)
          const nextY = Number(edits.focalPoint.y)
          if (nextX === existingDoc.focalX && nextY === existingDoc.focalY) {
            return args
          }
        }

        const wp = existingDoc[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined
        const sourceUrl = typeof wp?.url === 'string' && wp.url.trim() ? wp.url.trim() : undefined
        if (!sourceUrl || !isSafeHttpUrl(sourceUrl)) {
          return args
        }

        // Only allow private/localhost targets if they match the configured WordPress endpoint origin
        const trustedOrigin = hasSameOrigin(sourceUrl, options.endpoint)
        if (!trustedOrigin) {
          validateEndpointURL(sourceUrl, {
            allowInsecureHttp: options.security.allowInsecureHttp,
            disallowPrivateIPs: true,
          })
        }

        const controller = new AbortController()
        const timer = setTimeout(() => {
          controller.abort(
            new DOMException(`Request timed out after ${options.upload.timeout}ms`, 'TimeoutError'),
          )
        }, options.upload.timeout)

        try {
          const response = await fetch(sourceUrl, {
            method: 'GET',
            signal: controller.signal,
          })
          if (!response.ok) {
            logger.warn(
              `Failed to fetch WordPress image for crop/reprocess (HTTP ${response.status}) from ${sourceUrl}`,
            )
            return args
          }

          const buffer = Buffer.from(await response.arrayBuffer())
          const filename =
            wp?.filename ||
            (typeof existingDoc.filename === 'string' ? existingDoc.filename : 'media')
          const mimeType = normalizeMimeType(
            response.headers.get('content-type') || wp?.mimeType,
            filename,
          )

          req.file = {
            name: filename,
            data: buffer,
            mimetype: mimeType,
            size: buffer.byteLength,
          }
        } catch (err) {
          logger.warn(
            `Failed to fetch WordPress image for crop/reprocess: ${err instanceof Error ? err.message : String(err)}`,
          )
        } finally {
          clearTimeout(timer)
        }

        return args
      }

      const beforeChangeHook: CollectionBeforeChangeHook = async ({
        context,
        data,
        operation,
        originalDoc,
        req,
      }) => {
        if (context?.[SKIP_WP_CONTEXT_KEY]) {
          return data
        }

        const record = (data ?? {}) as Record<string, unknown>
        const file = req.file

        if (file && options.upload.enabled) {
          const altText = pickMetadataString(record, 'altText', 'alt')
          const caption = pickMetadataString(record, 'caption', 'caption')
          const description = pickMetadataString(record, 'description', 'description')
          const title = typeof record.title === 'string' ? record.title : undefined

          const fileInput = {
            altText,
            buffer: file.data && file.data.byteLength > 0 ? file.data : undefined,
            caption,
            description,
            filename: file.name,
            mimeType: file.mimetype,
            size: file.size,
            tempFilePath: file.tempFilePath,
            title,
          }

          if (operation === 'update') {
            const prevWp = (originalDoc as Record<string, unknown> | undefined)?.[
              DEFAULT_FIELD_NAME
            ] as Partial<WordPressFieldData> | undefined
            const previousAttachmentId =
              typeof prevWp?.attachmentId === 'number' ? prevWp.attachmentId : undefined

            const replaced = await adapter.replace({
              ...fileInput,
              previousAttachmentId,
            })

            return {
              ...record,
              ...buildUploadDataPatch(replaced),
            }
          }

          const uploaded = await adapter.upload(fileInput)
          return {
            ...record,
            ...buildUploadDataPatch(uploaded),
          }
        }

        // Metadata-only update for an existing linked WordPress attachment
        if (operation === 'update' && !file) {
          const origRecord = (originalDoc ?? {}) as Record<string, unknown>
          const prevWp = origRecord[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined
          const attachmentId = prevWp?.attachmentId

          if (typeof attachmentId === 'number' && attachmentId > 0) {
            const altText = pickMetadataString(record, 'altText', 'alt')
            const caption = pickMetadataString(record, 'caption', 'caption')
            const description = pickMetadataString(record, 'description', 'description')

            const prevAlt = pickMetadataString(origRecord, 'altText', 'alt')
            const prevCaption = pickMetadataString(origRecord, 'caption', 'caption')
            const prevDescription = pickMetadataString(origRecord, 'description', 'description')

            const patch: WordPressUpdateMediaInput = {}
            if (altText !== undefined && altText !== prevAlt) {
              patch.alt_text = altText
            }
            if (caption !== undefined && caption !== prevCaption) {
              patch.caption = caption
            }
            if (description !== undefined && description !== prevDescription) {
              patch.description = description
            }

            if (Object.keys(patch).length > 0) {
              try {
                await adapter.updateMetadata(attachmentId, patch)
                record[DEFAULT_FIELD_NAME] = {
                  ...prevWp,
                  ...(record[DEFAULT_FIELD_NAME] as Record<string, unknown> | undefined),
                  ...(patch.alt_text !== undefined ? { altText: patch.alt_text } : {}),
                  ...(patch.caption !== undefined ? { caption: patch.caption } : {}),
                  ...(patch.description !== undefined ? { description: patch.description } : {}),
                  syncedAt: new Date().toISOString(),
                }
              } catch (err) {
                logger.warn(
                  `Failed to sync metadata update for WordPress attachment ${attachmentId}: ${err instanceof Error ? err.message : String(err)}`,
                )
              }
            }
          }
        }

        // When proxy mode is enabled, afterRead rewrites wordpress.url and wordpress.sizes.* to
        // proxy URLs. On metadata-only updates, always preserve the canonical upstream URLs.
        if (options.proxy && operation === 'update' && !file) {
          const origWp = (originalDoc as Record<string, unknown> | undefined)?.[
            DEFAULT_FIELD_NAME
          ] as Partial<WordPressFieldData> | undefined
          if (origWp?.url) {
            record[DEFAULT_FIELD_NAME] = {
              ...(origWp),
              ...(record[DEFAULT_FIELD_NAME] as Record<string, unknown> | undefined),
              ...(origWp.sizes ? { sizes: origWp.sizes } : {}),
              url: origWp.url,
            }
          }
        }

        const currentWp = record[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined
        if (typeof currentWp?.url === 'string' && currentWp.url.trim()) {
          record.url = currentWp.url
        }

        return record
      }

      const afterReadHook: CollectionAfterReadHook = ({ context, doc, req }) => {
        if (!doc || typeof doc !== 'object') {
          return doc
        }
        const record = doc as Record<string, unknown>
        const wp = record[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined

        if (!wp || typeof wp.url !== 'string' || !wp.url.trim()) {
          return record
        }

        // Preserve raw WordPress URLs for internal plugin reads (sync, crop prefetch, etc.)
        if (context?.[SKIP_WP_CONTEXT_KEY]) {
          return record
        }

        if (options.proxy) {
          const filename =
            (typeof record.filename === 'string' && record.filename.trim()
              ? record.filename
              : undefined) || wp.filename
          if (filename) {
            const proxyOpts = {
              apiRoute: req?.payload?.config?.routes?.api || '/api',
              collection: options.collection,
              filename,
              serverURL: req?.payload?.config?.serverURL,
            }
            record.url = buildProxyURL(proxyOpts)
            const thumb = getThumbnailURL(record, { ...proxyOpts, proxy: true })
            if (thumb) {
              record.thumbnailURL = thumb
            }
            record[DEFAULT_FIELD_NAME] = rewriteWordPressUrlsToProxy(wp, proxyOpts)
            return record
          }
        }

        // Always restore the canonical external WordPress URL so Payload's
        // generateFilePathOrURL() cannot overwrite it when config.serverURL is empty.
        record.url = wp.url
        const thumb = getThumbnailURL(record)
        if (thumb) {
          record.thumbnailURL = thumb
        }

        return record
      }

      const afterDeleteHook: CollectionAfterDeleteHook = async ({ context, doc }) => {
        if (context?.[SKIP_WP_CONTEXT_KEY] || !options.delete.enabled) {
          return doc
        }

        const wp = (doc as Record<string, unknown> | undefined)?.[DEFAULT_FIELD_NAME] as
          | Partial<WordPressFieldData>
          | undefined
        const attachmentId = wp?.attachmentId

        if (typeof attachmentId !== 'number' || attachmentId <= 0) {
          return doc
        }

        await adapter.delete(attachmentId)
        return doc
      }

      const baseUpload: UploadConfig =
        typeof collection.upload === 'object' ? { ...collection.upload } : {}

      const existingHandlers = baseUpload.handlers ?? []
      const wpFileHandler: NonNullable<UploadConfig['handlers']>[number] = async (req, args) => {
        let docRecord = args.doc as unknown as Record<string, unknown> | undefined
        let wp = docRecord?.[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined

        // Payload's checkFileAccess() returns undefined when access.read evaluates to boolean true,
        // so look up the raw document directly from the database by filename when needed.
        if ((!wp || typeof wp.url !== 'string' || !wp.url.trim()) && req.payload?.db?.findOne) {
          const found = await req.payload.db.findOne({
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
            collection: args.params.collection as CollectionSlug,
            req,
            where: {
              filename: {
                equals: args.params.filename,
              },
            },
          })
          if (found && typeof found === 'object') {
            docRecord = found as unknown as Record<string, unknown>
            wp = docRecord[DEFAULT_FIELD_NAME] as Partial<WordPressFieldData> | undefined
          }
        }

        const requestedSize = req.searchParams?.get('size')
        const sizeUrl =
          requestedSize && isValidSizeKey(requestedSize) ? wp?.sizes?.[requestedSize] : undefined
        const targetUrl =
          typeof sizeUrl === 'string' && sizeUrl.trim()
            ? sizeUrl
            : typeof wp?.url === 'string'
              ? wp.url
              : undefined

        if (!targetUrl || !isSafeHttpUrl(targetUrl)) {
          return new Response('Media file not found.', { status: 404 })
        }

        if (!options.proxy) {
          return Response.redirect(targetUrl, 302)
        }

        // SSRF safeguard: allow private/localhost origins only when matching the configured WP endpoint
        if (!hasSameOrigin(targetUrl, options.endpoint)) {
          try {
            validateEndpointURL(targetUrl, {
              allowInsecureHttp: options.security.allowInsecureHttp,
              disallowPrivateIPs: true,
            })
          } catch {
            return new Response('Media file unavailable.', { status: 403 })
          }
        }

        const upstreamHeaders = new Headers()
        const rangeHeader = req.headers?.get('range')
        if (rangeHeader) {
          upstreamHeaders.set('Range', rangeHeader)
        }

        const controller = new AbortController()
        const timer = setTimeout(() => {
          controller.abort(
            new DOMException(`Request timed out after ${options.upload.timeout}ms`, 'TimeoutError'),
          )
        }, options.upload.timeout)

        try {
          const upstream = await fetch(targetUrl, {
            headers: upstreamHeaders,
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
          })

          if (!upstream.ok || !upstream.body) {
            return new Response('Media file unavailable.', {
              status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
            })
          }

          const responseHeaders = new Headers()
          for (const headerName of [
            'accept-ranges',
            'cache-control',
            'content-length',
            'content-range',
            'content-type',
            'etag',
          ]) {
            const headerVal = upstream.headers.get(headerName)
            if (headerVal) {
              responseHeaders.set(headerName, headerVal)
            }
          }
          if (!responseHeaders.has('cache-control')) {
            responseHeaders.set('cache-control', 'public, max-age=31536000, immutable')
          }

          return new Response(upstream.body, {
            headers: responseHeaders,
            status: upstream.status,
          })
        } catch {
          return new Response('Media file unavailable.', { status: 502 })
        } finally {
          clearTimeout(timer)
        }
      }

      const uploadConfig: UploadConfig = {
        ...baseUpload,
        adapter: ADAPTER_NAME,
        adminThumbnail:
          baseUpload.adminThumbnail ??
          (({ doc }) => getThumbnailURL(doc, { collection: options.collection, proxy: options.proxy })),
        disableLocalStorage: options.upload.enabled ? true : baseUpload.disableLocalStorage,
        filesRequiredOnCreate:
          baseUpload.filesRequiredOnCreate ?? (options.sync.enabled ? false : true),
        handlers: [wpFileHandler, ...existingHandlers],
        skipSafeFetch: mergeSkipSafeFetch(baseUpload.skipSafeFetch, options.endpoint),
      }

      return {
        ...collection,
        fields,
        hooks: {
          ...collection.hooks,
          afterDelete: [...(collection.hooks?.afterDelete ?? []), afterDeleteHook],
          afterRead: [...(collection.hooks?.afterRead ?? []), afterReadHook],
          beforeChange: [beforeChangeHook, ...(collection.hooks?.beforeChange ?? [])],
          beforeOperation: [beforeOperationHook, ...(collection.hooks?.beforeOperation ?? [])],
        },
        upload: uploadConfig,
      }
    })

    if (!options.enabled) {
      return {
        ...config,
        collections,
      }
    }

    const client = new WordPressClient({
      applicationPassword: options.applicationPassword,
      endpoint: options.endpoint,
      logger,
      logging: options.logging,
      retryAttempts: options.upload.retryAttempts,
      retryBaseDelayMs: options.upload.retryBaseDelayMs,
      security: options.security,
      timeout: options.upload.timeout,
      username: options.username,
    })

    const adapter = new WordPressStorageAdapter({
      client,
      logger,
      options,
      syncHandler: (payload, syncOpts) => syncWordPressMedia({ options: syncOpts, payload }),
    })

    const incomingOnInit = config.onInit
    const onInit: Config['onInit'] = async (payload) => {
      if (incomingOnInit) {
        await incomingOnInit(payload)
      }

      registerRuntime(payload, {
        adapter,
        client,
        logger,
        options,
      })

      logger.info(
        `Initialized for collection "${options.collection}" -> ${options.endpoint}`,
      )
    }

    const endpoints = [
      ...(config.endpoints ?? []),
      ...createWordPressMediaEndpoints(options.admin.access),
    ]

    const currentDir = path.dirname(fileURLToPath(import.meta.url))
    const cliScriptPath = path.resolve(currentDir, 'sync/cli.js')
    const bin = [
      ...(config.bin ?? []),
      {
        key: 'wordpress-media:sync',
        scriptPath: cliScriptPath,
      },
    ]

    const admin = options.admin.enabled
      ? {
          ...config.admin,
          components: {
            ...config.admin?.components,
            beforeDashboard: [
              ...(config.admin?.components?.beforeDashboard ?? []),
              '@zoro-dev/payload-wordpress-media/rsc#MediaSettings',
            ],
          },
        }
      : config.admin

    return {
      ...config,
      admin,
      bin,
      collections,
      endpoints,
      onInit,
    }
  }
