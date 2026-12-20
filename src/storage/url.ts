import type { WordPressFieldData, WordPressStoredSizes } from '../types.js'

import { DEFAULT_COLLECTION_SLUG } from '../constants.js'

export interface MediaWithWordPress {
  filename?: null | string
  thumbnailURL?: null | string
  url?: null | string
  wordpress?: null | Partial<WordPressFieldData>
}

export interface BuildProxyURLArgs {
  apiRoute?: string
  collection?: string
  filename: string
  serverURL?: string
  size?: keyof WordPressStoredSizes
}

/**
 * Builds the Payload-served proxy URL for a media document (e.g. `/api/media/file/banner.jpg`).
 * Appends `?size=<size>` when requesting a WordPress-generated image size through the proxy.
 */
export function buildProxyURL({
  apiRoute = '/api',
  collection = DEFAULT_COLLECTION_SLUG,
  filename,
  serverURL,
  size,
}: BuildProxyURLArgs): string {
  const normalizedApi = `/${apiRoute.replace(/^\/+|\/+$/g, '')}`
  const basePath = `${normalizedApi}/${encodeURIComponent(collection)}/file/${encodeURIComponent(filename)}`
  const query = size ? `?size=${encodeURIComponent(size)}` : ''
  const origin = serverURL ? serverURL.replace(/\/+$/, '') : ''
  return `${origin}${basePath}${query}`
}

/**
 * Returns the canonical public URL for a Payload media document.
 * Never proxies through Payload unless `proxy: true` is passed (or the document already stores a proxy URL).
 */
export function getURL(
  media: MediaWithWordPress | null | undefined,
  options?: { apiRoute?: string; collection?: string; proxy?: boolean; serverURL?: string },
): null | string {
  if (!media) {
    return null
  }
  if (options?.proxy) {
    const filename = media.filename || media.wordpress?.filename
    if (filename) {
      return buildProxyURL({
        apiRoute: options.apiRoute,
        collection: options.collection,
        filename,
        serverURL: options.serverURL,
      })
    }
  }
  if (typeof media.wordpress?.url === 'string' && media.wordpress.url.trim()) {
    return media.wordpress.url
  }
  if (typeof media.url === 'string' && media.url.trim()) {
    return media.url
  }
  return null
}

/**
 * Returns the preferred thumbnail URL for Payload admin previews.
 * Uses the Payload proxy URL when `proxy: true` is configured so WordPress URLs are not exposed.
 */
export function getThumbnailURL(
  media: null | Record<string, unknown> | undefined,
  options?: { apiRoute?: string; collection?: string; proxy?: boolean; serverURL?: string },
): null | string {
  if (!media) {
    return null
  }
  const wp = media.wordpress as Partial<WordPressFieldData> | undefined
  if (options?.proxy) {
    const filename =
      (typeof media.filename === 'string' && media.filename.trim() ? media.filename : undefined) ||
      wp?.filename
    if (filename) {
      const size: keyof WordPressStoredSizes | undefined = wp?.sizes?.thumbnail
        ? 'thumbnail'
        : wp?.sizes?.medium
          ? 'medium'
          : undefined
      return buildProxyURL({
        apiRoute: options.apiRoute,
        collection: options.collection,
        filename,
        serverURL: options.serverURL,
        size,
      })
    }
  }
  if (wp?.sizes?.thumbnail) {
    return wp.sizes.thumbnail
  }
  if (wp?.sizes?.medium) {
    return wp.sizes.medium
  }
  if (typeof wp?.url === 'string' && wp.url.trim()) {
    return wp.url
  }
  return null
}
