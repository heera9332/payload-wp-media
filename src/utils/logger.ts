import type { LoggingOptions, LogLevel } from '../types.js'

import { LOG_PREFIX } from '../constants.js'

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  error: 40,
  info: 20,
  warn: 30,
}

const SECRET_PATTERNS: RegExp[] = [
  /(authorization\s*[:=]\s*)(?:basic|bearer)\s+[^\s"',}]+/gi,
  /(basic\s+)[A-Z0-9+/=]{8,}/gi,
  /(application[_-]?password["']?\s*[:=]\s*["']?)[^"',}\s]+/gi,
]

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  let result = input

  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) {
      result = result.split(secret).join('[REDACTED]')
      const trimmed = secret.replace(/\s+/g, '')
      if (trimmed.length >= 4 && trimmed !== secret) {
        result = result.split(trimmed).join('[REDACTED]')
      }
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '$1[REDACTED]')
  }

  return result
}

function sanitizeValue(value: unknown, extraSecrets: string[], seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') {
    return redactSecrets(value, extraSecrets)
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSecrets(value.message, extraSecrets),
      ...('statusCode' in value ? { statusCode: (value as { statusCode?: unknown }).statusCode } : {}),
      ...('operation' in value ? { operation: (value as { operation?: unknown }).operation } : {}),
      ...('wordpressMessage' in value && typeof (value as { wordpressMessage?: unknown }).wordpressMessage === 'string'
        ? { wordpressMessage: redactSecrets((value as { wordpressMessage: string }).wordpressMessage, extraSecrets) }
        : {}),
    }
  }

  if (!value || typeof value !== 'object') {
    return value
  }

  if (seen.has(value)) {
    return '[Circular]'
  }
  seen.add(value)

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, extraSecrets, seen))
  }

  const sanitized: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (/^(?:authorization|password|applicationpassword|application_password|secret|token|cookie)$/i.test(key)) {
      sanitized[key] = '[REDACTED]'
    } else {
      sanitized[key] = sanitizeValue(entry, extraSecrets, seen)
    }
  }
  return sanitized
}

export interface PluginLogger {
  debug: (message: string, meta?: Record<string, unknown>) => void
  error: (message: string, meta?: Record<string, unknown>) => void
  info: (message: string, meta?: Record<string, unknown>) => void
  warn: (message: string, meta?: Record<string, unknown>) => void
}

export function createLogger(
  options: LoggingOptions = {},
  extraSecrets: string[] = [],
): PluginLogger {
  const enabled = options.enabled ?? true
  const level: LogLevel = options.level ?? 'info'
  const minPriority = LEVEL_PRIORITY[level]

  const emit = (targetLevel: LogLevel, message: string, meta?: Record<string, unknown>) => {
    if (!enabled || LEVEL_PRIORITY[targetLevel] < minPriority) {
      return
    }

    const safeMessage = `${LOG_PREFIX} ${redactSecrets(message, extraSecrets)}`
    const safeMeta = meta ? sanitizeValue(meta, extraSecrets) : undefined

    /* eslint-disable no-console */
    const writer =
      targetLevel === 'error'
        ? console.error
        : targetLevel === 'warn'
          ? console.warn
          : targetLevel === 'debug'
            ? console.debug
            : console.info
    /* eslint-enable no-console */

    if (safeMeta !== undefined) {
      writer(safeMessage, safeMeta)
    } else {
      writer(safeMessage)
    }
  }

  return {
    debug: (message, meta) => emit('debug', message, meta),
    error: (message, meta) => emit('error', message, meta),
    info: (message, meta) => emit('info', message, meta),
    warn: (message, meta) => emit('warn', message, meta),
  }
}
