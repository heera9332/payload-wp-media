import path from 'path'

const MIME_BY_EXTENSION: Record<string, string> = {
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.webp': 'image/webp',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
}

const MIME_TYPE_PATTERN = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/

export function normalizeMimeType(mimeType: string | undefined, filename?: string): string {
  if (mimeType) {
    const cleaned = mimeType.split(';')[0]?.trim().toLowerCase()
    if (cleaned && MIME_TYPE_PATTERN.test(cleaned)) {
      return cleaned
    }
  }

  if (filename) {
    const ext = path.extname(filename).toLowerCase()
    if (ext && MIME_BY_EXTENSION[ext]) {
      return MIME_BY_EXTENSION[ext]
    }
  }

  return 'application/octet-stream'
}

export function isValidMimeType(mimeType: string): boolean {
  const cleaned = mimeType.split(';')[0]?.trim().toLowerCase()
  return Boolean(cleaned && MIME_TYPE_PATTERN.test(cleaned))
}

export function matchesMimeAllowList(mimeType: string, allowList: string[]): boolean {
  const normalized = mimeType.split(';')[0]?.trim().toLowerCase()
  if (!normalized || !MIME_TYPE_PATTERN.test(normalized)) {
    return false
  }

  return allowList.some((pattern) => {
    const p = pattern.trim().toLowerCase()
    if (p === '*' || p === '*/*') {
      return true
    }
    if (p.endsWith('/*')) {
      return normalized.startsWith(p.slice(0, -1))
    }
    return normalized === p
  })
}
