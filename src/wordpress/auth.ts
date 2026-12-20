import { WordPressAuthenticationError } from './errors.js'

export interface WordPressAuthCredentials {
  applicationPassword: string
  username: string
}

/**
 * Creates an HTTP Basic Authorization header value for WordPress Application Passwords.
 * Credentials are never logged or returned in plaintext.
 */
export function createBasicAuthHeader(credentials: WordPressAuthCredentials): string {
  const username = credentials.username?.trim()
  const applicationPassword = credentials.applicationPassword?.trim()

  if (!username || !applicationPassword) {
    throw new WordPressAuthenticationError(
      'Both WordPress username and applicationPassword are required for authentication.',
      {
        code: 'MISSING_CREDENTIALS',
        operation: 'connection',
        statusCode: 401,
      },
    )
  }

  if (username.includes(':')) {
    throw new WordPressAuthenticationError(
      'WordPress username must not contain a colon (:) character for Basic authentication.',
      {
        code: 'INVALID_CREDENTIALS',
        operation: 'connection',
        statusCode: 400,
      },
    )
  }

  const encoded = Buffer.from(`${username}:${applicationPassword}`, 'utf8').toString('base64')
  return `Basic ${encoded}`
}
