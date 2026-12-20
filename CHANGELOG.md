# Changelog

All notable changes to `@zoro-dev/payload-wordpress-media` will be documented in this file.

## [1.0.0] - 2026-12-20

### Added
- `wordpressMedia()` Payload CMS 3.x plugin with strict TypeScript configuration and early validation.
- Standalone `WordPressClient` using native `fetch`, HTTP Basic Application Password authentication, `AbortController` timeouts, controlled exponential backoff retries (`408, 429, 500, 502, 503, 504`), and direct binary/streamed uploads.
- Extensible `MediaStorageAdapter` interface and `WordPressStorageAdapter` implementation (`upload`, `replace`, `delete`, `updateMetadata`, `getURL`, `sync`).
- Nested `wordpress` metadata group field with unique, indexed `attachmentId` and WordPress image size URLs.
- Safe replacement fallback (upload new, preserve metadata, delete previous).
- Idempotent paginated media sync (`syncWordPressMedia()`, `syncWordPressMediaWithClient()`), export helper (`exportMediaToWordPress()`), read-only orphan detection (`findOrphanedWordPressMedia()`), and Payload CLI bin script (`wordpress-media:sync`).
- Admin dashboard status widget (`MediaSettings`, `ConnectionStatus`, `SyncMedia`) and authenticated endpoints (`/wordpress-media/status`, `/wordpress-media/test-connection`, `/wordpress-media/sync`).
- Typed error hierarchy (`WordPressMediaError`, `WordPressAuthenticationError`, `WordPressUploadError`, `WordPressDeleteError`, `WordPressSyncError`, `WordPressConnectionError`).
- Security safeguards: URL/SSRF validation, HTTPS enforcement in production, filename sanitization, MIME validation, and secret-redacting structured logger.
- Unit & plugin test suite using Vitest with mocked WordPress REST API responses.
