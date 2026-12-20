import path from 'path'

import type { WordPressFieldData, WordPressStoredSizes } from '../types.js'
import type { WordPressMediaItem, WordPressRenderedField } from './types.js'

import { normalizeMimeType } from '../utils/mime.js'
import { sanitizeFilename } from '../utils/validation.js'

function stripHtmlTags(input: string): string {
  return input
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#039;/g, "'")
    .trim()
}

export function extractRenderedText(field?: WordPressRenderedField): string | undefined {
  if (!field) {
    return undefined
  }
  if (typeof field.raw === 'string' && field.raw.trim()) {
    return field.raw.trim()
  }
  if (typeof field.rendered === 'string' && field.rendered.trim()) {
    const cleaned = stripHtmlTags(field.rendered)
    return cleaned || undefined
  }
  return undefined
}

export function extractFilenameFromMediaItem(item: WordPressMediaItem): string {
  if (item.media_details?.file) {
    return sanitizeFilename(path.posix.basename(item.media_details.file))
  }

  if (item.source_url) {
    try {
      const parsed = new URL(item.source_url)
      const base = path.posix.basename(parsed.pathname)
      if (base && base !== '/') {
        return sanitizeFilename(decodeURIComponent(base))
      }
    } catch {
      // Fallback below
    }
  }

  return sanitizeFilename(item.slug || `wp-media-${item.id}`)
}

export function mapWordPressSizes(item: WordPressMediaItem): undefined | WordPressStoredSizes {
  const sizes = item.media_details?.sizes
  if (!sizes) {
    return undefined
  }

  const mapped: WordPressStoredSizes = {}
  if (sizes.thumbnail?.source_url) {
    mapped.thumbnail = sizes.thumbnail.source_url
  }
  if (sizes.medium?.source_url) {
    mapped.medium = sizes.medium.source_url
  }
  if (sizes.medium_large?.source_url) {
    mapped.mediumLarge = sizes.medium_large.source_url
  }
  if (sizes.large?.source_url) {
    mapped.large = sizes.large.source_url
  }
  if (sizes.full?.source_url) {
    mapped.full = sizes.full.source_url
  }

  return Object.keys(mapped).length > 0 ? mapped : undefined
}

export function mapWordPressMediaToFieldData(
  item: WordPressMediaItem,
  syncedAt: string = new Date().toISOString(),
): WordPressFieldData {
  const filename = extractFilenameFromMediaItem(item)
  const mimeType = normalizeMimeType(item.mime_type, filename)
  const sizes = mapWordPressSizes(item)
  const altText = item.alt_text?.trim() || undefined
  const caption = extractRenderedText(item.caption)
  const description = extractRenderedText(item.description)

  return {
    attachmentId: item.id,
    filename,
    mimeType,
    url: item.source_url,
    ...(altText !== undefined ? { altText } : {}),
    ...(caption !== undefined ? { caption } : {}),
    ...(item.date ? { date: item.date } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(sizes ? { sizes } : {}),
    ...(item.slug ? { slug: item.slug } : {}),
    syncedAt,
  }
}

export function mapWordPressMediaToPayloadDocument(
  item: WordPressMediaItem,
  syncedAt: string = new Date().toISOString(),
): Record<string, unknown> {
  const wp = mapWordPressMediaToFieldData(item, syncedAt)
  const width =
    typeof item.media_details?.width === 'number' ? item.media_details.width : undefined
  const height =
    typeof item.media_details?.height === 'number' ? item.media_details.height : undefined
  const filesize =
    typeof item.media_details?.filesize === 'number' ? item.media_details.filesize : undefined

  return {
    filename: wp.filename,
    mimeType: wp.mimeType,
    url: wp.url,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(filesize !== undefined ? { filesize } : {}),
    wordpress: wp,
  }
}
