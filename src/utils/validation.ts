import net from 'net'
import path from 'path'

import type {
  ResolvedWordPressMediaOptions,
  SecurityOptions,
  WordPressMediaPluginOptions,
} from '../types.js'

import {
  BLOCKED_METADATA_HOSTNAMES,
  DEFAULT_COLLECTION_SLUG,
  DEFAULT_RETRY_ATTEMPTS,
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_SYNC_PER_PAGE,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  MAX_SYNC_PER_PAGE,
} from '../constants.js'
import { WordPressMediaError } from '../wordpress/errors.js'
import { isValidMimeType, matchesMimeAllowList } from './mime.js'

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false
  }
  const [a, b] = parts
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  return (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80:') ||
    lower.startsWith('::ffff:127.') ||
    lower.startsWith('::ffff:10.') ||
    lower.startsWith('::ffff:169.254.') ||
    lower.startsWith('::ffff:192.168.')
  )
}

function isLinkLocalIP(hostname: string): boolean {
  const stripped = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (net.isIPv4(stripped)) {
    return stripped.startsWith('169.254.')
  }
  if (net.isIPv6(stripped)) {
    return stripped.startsWith('fe80:') || stripped.startsWith('::ffff:169.254.')
  }
  return false
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const stripped = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (stripped === 'localhost' || stripped.endsWith('.localhost')) {
    return true
  }
  if (net.isIPv4(stripped)) {
    return isPrivateIPv4(stripped)
  }
  if (net.isIPv6(stripped)) {
    return isPrivateIPv6(stripped)
  }
  return false
}

export interface EndpointValidationResult {
  isInsecureHttp: boolean
  normalizedUrl: string
  warning?: string
}

/**
 * Validates and normalizes the WordPress endpoint URL with SSRF safeguards.
 */
export function validateEndpointURL(
  rawEndpoint: string,
  security: SecurityOptions = {},
): EndpointValidationResult {
  if (!rawEndpoint || typeof rawEndpoint !== 'string' || !rawEndpoint.trim()) {
    throw new WordPressMediaError('WordPress endpoint URL is required.', {
      code: 'INVALID_ENDPOINT',
      operation: 'config',
    })
  }

  let parsed: URL
  try {
    parsed = new URL(rawEndpoint.trim())
  } catch (cause) {
    throw new WordPressMediaError(`Invalid WordPress endpoint URL: "${rawEndpoint}".`, {
      cause,
      code: 'INVALID_ENDPOINT',
      operation: 'config',
    })
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new WordPressMediaError(
      `Unsupported WordPress endpoint protocol "${parsed.protocol}". Only https: and http: are allowed.`,
      {
        code: 'INVALID_ENDPOINT',
        operation: 'config',
      },
    )
  }

  if (parsed.username || parsed.password) {
    throw new WordPressMediaError(
      'Do not embed credentials inside the WordPress endpoint URL. Use username and applicationPassword options instead.',
      {
        code: 'INVALID_ENDPOINT',
        operation: 'config',
      },
    )
  }

  const hostname = parsed.hostname.toLowerCase()
  if (BLOCKED_METADATA_HOSTNAMES.has(hostname) || isLinkLocalIP(hostname)) {
    throw new WordPressMediaError(
      `WordPress endpoint host "${hostname}" is blocked for security reasons (SSRF protection).`,
      {
        code: 'BLOCKED_ENDPOINT',
        operation: 'config',
      },
    )
  }

  if (security.disallowPrivateIPs && isPrivateOrLocalHostname(hostname)) {
    throw new WordPressMediaError(
      `WordPress endpoint host "${hostname}" resolves to a private or loopback address which is disallowed.`,
      {
        code: 'BLOCKED_ENDPOINT',
        operation: 'config',
      },
    )
  }

  const isInsecureHttp = parsed.protocol === 'http:'
  const isProduction = process.env.NODE_ENV === 'production'

  let warning: string | undefined
  if (isInsecureHttp) {
    if (isProduction && !security.allowInsecureHttp) {
      throw new WordPressMediaError(
        'Insecure HTTP WordPress endpoint is not allowed in production. Use HTTPS or set security.allowInsecureHttp = true.',
        {
          code: 'INSECURE_ENDPOINT',
          operation: 'config',
        },
      )
    }
    warning =
      'WordPress endpoint uses insecure HTTP. HTTPS is strongly recommended to protect Application Password credentials in transit.'
  }

  // Remove trailing slashes and any query/hash fragments for a clean base URL
  parsed.search = ''
  parsed.hash = ''
  const normalizedUrl = parsed.toString().replace(/\/+$/, '')

  return {
    isInsecureHttp,
    normalizedUrl,
    warning,
  }
}

/**
 * Sanitizes an untrusted filename for safe use in WordPress uploads and Content-Disposition headers.
 * Prevents path traversal, control characters, CRLF header injection, and quotes.
 */
export function sanitizeFilename(rawFilename: string): string {
  if (!rawFilename || typeof rawFilename !== 'string') {
    return `upload-${Date.now()}`
  }

  // Remove null bytes and control characters (including CR/LF)
  const noControl = Array.from(rawFilename)
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code >= 0x20 && code !== 0x7f
    })
    .join('')

  // Normalize Windows and POSIX separators and keep only basename
  const normalizedSeparators = noControl.replace(/\\/g, '/')
  const base = path.posix.basename(normalizedSeparators).trim()

  if (!base || base === '.' || base === '..') {
    return `upload-${Date.now()}`
  }

  const ext = path.posix.extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base

  const safeStem = stem
    .replace(/\.{2,}/g, '.')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)

  const safeExt = ext
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .slice(0, 16)

  const finalStem = safeStem || `upload-${Date.now()}`
  return `${finalStem}${safeExt === '.' ? '' : safeExt}`
}

/**
 * Validates that a MIME type is well-formed and optionally matches an allowlist.
 */
export function validateMimeType(mimeType: string, allowedMimeTypes?: string[]): void {
  if (!isValidMimeType(mimeType)) {
    throw new WordPressMediaError(`Invalid MIME type: "${mimeType}".`, {
      code: 'INVALID_MIME_TYPE',
      operation: 'upload',
    })
  }

  if (allowedMimeTypes && allowedMimeTypes.length > 0) {
    if (!matchesMimeAllowList(mimeType, allowedMimeTypes)) {
      throw new WordPressMediaError(
        `MIME type "${mimeType}" is not allowed by the configured upload allowlist.`,
        {
          code: 'DISALLOWED_MIME_TYPE',
          operation: 'upload',
        },
      )
    }
  }
}

/**
 * Validates and resolves plugin options with sensible defaults.
 * Fails early for invalid configuration when the plugin is enabled.
 */
export function validateAndResolveOptions(
  options: WordPressMediaPluginOptions,
): { options: ResolvedWordPressMediaOptions; warnings: string[] } {
  const warnings: string[] = []
  const enabled = options.enabled ?? true

  const security: Required<SecurityOptions> = {
    allowInsecureHttp: options.security?.allowInsecureHttp ?? false,
    disallowPrivateIPs: options.security?.disallowPrivateIPs ?? false,
  }

  const collection = (options.collection ?? DEFAULT_COLLECTION_SLUG).trim()
  if (!collection) {
    throw new WordPressMediaError('Plugin option "collection" must be a non-empty string.', {
      code: 'INVALID_COLLECTION',
      operation: 'config',
    })
  }

  const timeout = options.upload?.timeout ?? DEFAULT_UPLOAD_TIMEOUT_MS
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new WordPressMediaError('Plugin option "upload.timeout" must be a positive number of milliseconds.', {
      code: 'INVALID_TIMEOUT',
      operation: 'config',
    })
  }

  const retryAttempts = options.upload?.retryAttempts ?? DEFAULT_RETRY_ATTEMPTS
  if (!Number.isInteger(retryAttempts) || retryAttempts < 0 || retryAttempts > 10) {
    throw new WordPressMediaError('Plugin option "upload.retryAttempts" must be an integer between 0 and 10.', {
      code: 'INVALID_RETRY_ATTEMPTS',
      operation: 'config',
    })
  }

  const retryBaseDelayMs = options.upload?.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS
  if (!Number.isFinite(retryBaseDelayMs) || retryBaseDelayMs < 0) {
    throw new WordPressMediaError('Plugin option "upload.retryBaseDelayMs" must be a non-negative number.', {
      code: 'INVALID_RETRY_DELAY',
      operation: 'config',
    })
  }

  const perPage = options.sync?.perPage ?? DEFAULT_SYNC_PER_PAGE
  if (!Number.isInteger(perPage) || perPage < 1 || perPage > MAX_SYNC_PER_PAGE) {
    throw new WordPressMediaError(
      `Plugin option "sync.perPage" must be an integer between 1 and ${MAX_SYNC_PER_PAGE}.`,
      {
        code: 'INVALID_SYNC_PER_PAGE',
        operation: 'config',
      },
    )
  }

  let normalizedEndpoint = options.endpoint?.trim() ?? ''
  const username = options.username?.trim() ?? ''
  const applicationPassword = options.applicationPassword ?? ''

  if (enabled) {
    const endpointCheck = validateEndpointURL(options.endpoint, security)
    normalizedEndpoint = endpointCheck.normalizedUrl
    if (endpointCheck.warning) {
      warnings.push(endpointCheck.warning)
    }

    if (!username) {
      throw new WordPressMediaError(
        'WordPress username is required when the plugin is enabled. Set options.username or WP_MEDIA_USERNAME.',
        {
          code: 'MISSING_CREDENTIALS',
          operation: 'config',
        },
      )
    }

    if (!applicationPassword || !applicationPassword.trim()) {
      throw new WordPressMediaError(
        'WordPress applicationPassword is required when the plugin is enabled. Set options.applicationPassword or WP_MEDIA_APPLICATION_PASSWORD.',
        {
          code: 'MISSING_CREDENTIALS',
          operation: 'config',
        },
      )
    }
  }

  return {
    options: {
      admin: {
        access: options.admin?.access,
        enabled: options.admin?.enabled ?? true,
      },
      applicationPassword,
      collection,
      delete: {
        continueOnError: options.delete?.continueOnError ?? false,
        enabled: options.delete?.enabled ?? true,
        force: options.delete?.force ?? true,
      },
      enabled,
      endpoint: normalizedEndpoint,
      logging: {
        enabled: options.logging?.enabled ?? true,
        level: options.logging?.level ?? 'info',
      },
      proxy: options.proxy ?? false,
      security,
      sync: {
        enabled: options.sync?.enabled ?? true,
        importExisting: options.sync?.importExisting ?? true,
        perPage,
        updateExisting: options.sync?.updateExisting ?? true,
      },
      upload: {
        allowedMimeTypes: options.upload?.allowedMimeTypes,
        enabled: options.upload?.enabled ?? true,
        retryAttempts,
        retryBaseDelayMs,
        timeout,
      },
      username,
    },
    warnings,
  }
}
