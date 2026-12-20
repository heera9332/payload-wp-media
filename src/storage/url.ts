import type { WordPressFieldData } from '../types.js'

export interface MediaWithWordPress {
  thumbnailURL?: null | string
  url?: null | string
  wordpress?: null | Partial<WordPressFieldData>
}

/**
 * Returns the canonical public WordPress URL for a Payload media document.
 * Never proxies through Payload by default.
 */
export function getURL(media: MediaWithWordPress | null | undefined): null | string {
  if (!media) {
    return null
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
 * Returns the preferred WordPress thumbnail URL for Payload admin previews.
 */
export function getThumbnailURL(media: null | Record<string, unknown> | undefined): null | string {
  if (!media) {
    return null
  }
  const wp = media.wordpress as Partial<WordPressFieldData> | undefined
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
