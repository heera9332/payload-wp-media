import type { WordPressMediaItem } from '../src/wordpress/types.js'

export function createMockMediaItem(
  overrides: Partial<WordPressMediaItem> = {},
): WordPressMediaItem {
  const id = overrides.id ?? 1842
  const slug = overrides.slug ?? `media-${id}`
  return {
    id,
    slug,
    alt_text: 'Sample alt text',
    caption: { raw: 'Sample caption', rendered: '<p>Sample caption</p>' },
    date: '2026-10-07T10:00:00',
    description: { raw: 'Sample description', rendered: '<p>Sample description</p>' },
    media_details: {
      file: `2026/10/${slug}.jpg`,
      filesize: 24576,
      height: 1080,
      sizes: {
        full: { source_url: `https://media.example.com/wp-content/uploads/2026/10/${slug}.jpg` },
        large: {
          source_url: `https://media.example.com/wp-content/uploads/2026/10/${slug}-1024x576.jpg`,
        },
        medium: {
          source_url: `https://media.example.com/wp-content/uploads/2026/10/${slug}-300x169.jpg`,
        },
        medium_large: {
          source_url: `https://media.example.com/wp-content/uploads/2026/10/${slug}-768x432.jpg`,
        },
        thumbnail: {
          source_url: `https://media.example.com/wp-content/uploads/2026/10/${slug}-150x150.jpg`,
        },
      },
      width: 1920,
    },
    mime_type: 'image/jpeg',
    source_url: `https://media.example.com/wp-content/uploads/2026/10/${slug}.jpg`,
    title: { raw: slug, rendered: slug },
    ...overrides,
  }
}

export function requestUrlString(input: Request | string | URL): string {
  if (typeof input === 'string') {
    return input
  }
  if (input instanceof URL) {
    return input.toString()
  }
  return input.url
}

export function jsonResponse(
  body: unknown,
  init: { headers?: Record<string, string>; status?: number } = {},
): Response {
  return new Response(JSON.stringify(body), {
    headers: {
      'content-type': 'application/json',
      ...init.headers,
    },
    status: init.status ?? 200,
  })
}
