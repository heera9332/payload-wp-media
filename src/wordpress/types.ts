export interface WordPressRenderedField {
  raw?: string
  rendered: string
}

export interface WordPressMediaSize {
  file?: string
  filesize?: number
  height?: number
  mime_type?: string
  source_url: string
  width?: number
}

export interface WordPressMediaSizes {
  [size: string]: undefined | WordPressMediaSize
  full?: WordPressMediaSize
  large?: WordPressMediaSize
  medium?: WordPressMediaSize
  medium_large?: WordPressMediaSize
  thumbnail?: WordPressMediaSize
}

export interface WordPressMediaDetails {
  file?: string
  filesize?: number
  height?: number
  sizes?: WordPressMediaSizes
  width?: number
}

export interface WordPressMediaItem {
  alt_text?: string
  caption?: WordPressRenderedField
  date?: string
  date_gmt?: string
  description?: WordPressRenderedField
  id: number
  media_details?: WordPressMediaDetails
  media_type?: string
  mime_type: string
  modified?: string
  slug: string
  source_url: string
  title?: WordPressRenderedField
}

export interface WordPressDeleteResponse {
  deleted: boolean
  previous?: WordPressMediaItem
}

export interface WordPressUserMe {
  capabilities?: Record<string, boolean>
  id: number
  name?: string
  roles?: string[]
  slug?: string
  username?: string
}

export interface WordPressApiIndex {
  description?: string
  gmt_offset?: number
  name?: string
  namespaces?: string[]
  url?: string
}

export interface WordPressErrorPayload {
  code?: string
  data?: {
    status?: number
  }
  message?: string
}

export interface WordPressListMediaResult {
  items: WordPressMediaItem[]
  page: number
  perPage: number
  total: number
  totalPages: number
}

export interface WordPressUpdateMediaInput {
  alt_text?: string
  caption?: string
  description?: string
  title?: string
}

export interface WordPressListMediaOptions {
  context?: 'edit' | 'view'
  mediaType?: 'application' | 'audio' | 'image' | 'text' | 'video'
  mimeType?: string
  order?: 'asc' | 'desc'
  orderby?: 'date' | 'id' | 'include' | 'modified' | 'slug' | 'title'
  page?: number
  perPage?: number
  search?: string
}

export interface WordPressUploadMediaInput {
  altText?: string
  body: (() => Buffer | ReadableStream<Uint8Array>) | Buffer | ReadableStream<Uint8Array>
  caption?: string
  contentLength?: number
  description?: string
  filename: string
  mimeType: string
  title?: string
}
