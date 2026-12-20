export type WordPressOperation =
  | 'config'
  | 'connection'
  | 'delete'
  | 'get'
  | 'list'
  | 'replace'
  | 'sync'
  | 'update'
  | 'upload'

export interface WordPressErrorDetails {
  cause?: unknown
  code?: string
  operation: WordPressOperation
  statusCode?: number
  wordpressMessage?: string
}

/**
 * Base error class for all Payload WordPress Media errors.
 * Never includes credentials or raw Authorization headers.
 */
export class WordPressMediaError extends Error {
  public readonly code?: string
  public readonly operation: WordPressOperation
  public readonly statusCode?: number
  public readonly wordpressMessage?: string

  constructor(message: string, details: WordPressErrorDetails) {
    super(message, details.cause !== undefined ? { cause: details.cause } : undefined)
    this.name = 'WordPressMediaError'
    this.operation = details.operation
    this.statusCode = details.statusCode
    this.wordpressMessage = details.wordpressMessage
    this.code = details.code
    Object.setPrototypeOf(this, new.target.prototype)
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      operation: this.operation,
      statusCode: this.statusCode,
      wordpressMessage: this.wordpressMessage,
    }
  }
}

export class WordPressAuthenticationError extends WordPressMediaError {
  constructor(message: string, details: { operation?: WordPressOperation } & Omit<WordPressErrorDetails, 'operation'>) {
    super(message, {
      ...details,
      operation: details.operation ?? 'connection',
      statusCode: details.statusCode ?? 401,
    })
    this.name = 'WordPressAuthenticationError'
  }
}

export class WordPressUploadError extends WordPressMediaError {
  constructor(message: string, details: Omit<WordPressErrorDetails, 'operation'> = {}) {
    super(message, {
      ...details,
      operation: 'upload',
    })
    this.name = 'WordPressUploadError'
  }
}

export class WordPressDeleteError extends WordPressMediaError {
  constructor(message: string, details: Omit<WordPressErrorDetails, 'operation'> = {}) {
    super(message, {
      ...details,
      operation: 'delete',
    })
    this.name = 'WordPressDeleteError'
  }
}

export class WordPressSyncError extends WordPressMediaError {
  constructor(message: string, details: Omit<WordPressErrorDetails, 'operation'> = {}) {
    super(message, {
      ...details,
      operation: 'sync',
    })
    this.name = 'WordPressSyncError'
  }
}

export class WordPressConnectionError extends WordPressMediaError {
  constructor(message: string, details: Omit<WordPressErrorDetails, 'operation'> = {}) {
    super(message, {
      ...details,
      operation: 'connection',
    })
    this.name = 'WordPressConnectionError'
  }
}
