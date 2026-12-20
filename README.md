# @zoro-dev/payload-wordpress-media

Production-ready **Payload CMS 3.x** plugin that uses the **WordPress Media Library** (via the standard WordPress REST API) as an external media storage provider.

Payload continues to manage your Media collection, relationships, and editorial experience, while WordPress stores and serves the actual media files directly from `https://media.example.com/wp-content/uploads/...`.

No companion WordPress plugin is required.

---

## Features

- Direct binary & streamed uploads to `/wp-json/wp/v2/media` (no base64 encoding)
- Clean, extensible `MediaStorageAdapter` architecture + standalone `WordPressClient`
- WordPress Application Password authentication (HTTP Basic Auth, strictly server-side)
- Remote deletion (`?force=true` configurable) with explicit error handling and optional `continueOnError`
- Safe media replacement strategy (uploads replacement first, preserves metadata, removes old attachment)
- WordPress metadata sync (`attachmentId`, `url`, `filename`, `mimeType`, `slug`, `date`, `altText`, `caption`, `description`, `sizes`, `syncedAt`)
- Unique `wordpress.attachmentId` key for idempotent imports/updates
- Paginated WordPress media synchronization (`X-WP-Total`, `X-WP-TotalPages`)
- Read-only orphan detection (`findOrphanedWordPressMedia()`)
- Connection & capability test (`testWordPressConnection()`)
- Custom typed error hierarchy (`WordPressMediaError`, `WordPressAuthenticationError`, `WordPressUploadError`, `WordPressDeleteError`, `WordPressSyncError`, `WordPressConnectionError`)
- Controlled retries with exponential backoff (`408, 429, 500, 502, 503, 504`) and `AbortController` timeouts
- Security hardening: SSRF protection, filename sanitization, MIME validation, secret-redacting logger
- Admin dashboard status widget (`ConnectionStatus` / `MediaSettings`) and authenticated API endpoints
- Direct WordPress URLs (no proxying by default; optional `proxy: true`)
- Payload CLI bin script (`wordpress-media:sync`)

---

## Installation

```bash
npm install @zoro-dev/payload-wordpress-media
```

Peer dependency: `payload` `^3.90.0` (Node.js `>=20.18.1`).

---

## WordPress Configuration

1. **Create a dedicated WordPress user** (for example, `payload-media`) with at least **Author** or **Editor** permissions (`upload_files`, `delete_posts`, and `delete_others_posts` if deleting media uploaded by other users).
2. **Generate an Application Password**:
   - In WordPress Admin, go to **Users → Profile → Application Passwords**.
   - Enter a name (e.g., `Payload CMS`) and click **Add New Application Password**.
   - Copy the generated password immediately.
3. **Ensure the REST API is enabled**:
   - Verify `https://media.example.com/wp-json/wp/v2/media` is reachable and not blocked by security plugins or firewalls.
   - Ensure your web server forwards the `Authorization` header to PHP (some Apache/FastCGI configs strip it unless `CGIPassAuth On` is set).
4. **Verify upload limits on WordPress/PHP** for large media:

```ini
upload_max_filesize = 64M
post_max_size = 64M
memory_limit = 256M
max_execution_time = 120
```

Also verify nginx `client_max_body_size 64m;` if applicable.

---

## Environment Variables

```env
WP_MEDIA_URL=https://media.example.com
WP_MEDIA_USERNAME=payload-media
WP_MEDIA_APPLICATION_PASSWORD=xxxx xxxx xxxx xxxx
WP_MEDIA_PROXY=false
```

Never commit credentials to source control and never expose them via `NEXT_PUBLIC_*` variables.

---

## Proxy Mode (Hide WordPress URL)

If you do **not** want to expose your WordPress domain/URLs to the frontend or API consumers, enable `proxy: true`:

```ts
wordpressMedia({
  endpoint: process.env.WP_MEDIA_URL!,
  username: process.env.WP_MEDIA_USERNAME!,
  applicationPassword: process.env.WP_MEDIA_APPLICATION_PASSWORD!,
  proxy: true,
})
```

When `proxy: true` is enabled:

- `doc.url` and `doc.wordpress.url` are rewritten in API responses to `/api/<collection>/file/<filename>`.
- `doc.thumbnailURL` and `doc.wordpress.sizes.*` are rewritten to `/api/<collection>/file/<filename>?size=<size>`.
- `GET /api/<collection>/file/<filename>` (and `?size=thumbnail|medium|mediumLarge|large|full`) streams the file directly from WordPress server-side with `Range`, `Content-Type`, `Content-Length`, `ETag`, and `Cache-Control` forwarding.
- The upstream WordPress URL is never persisted as a rewritten value on metadata-only saves, never leaked in error responses, and never sent in redirect `Location` headers.
- Note: if using `proxy: true`, you do not need to add your WordPress hostname to `next.config.ts` `images.remotePatterns`.

---

## Payload Configuration

```ts
import { buildConfig } from 'payload'
import { wordpressMedia } from '@zoro-dev/payload-wordpress-media'

export default buildConfig({
  collections: [
    {
      slug: 'media',
      upload: true,
      fields: [{ name: 'alt', type: 'text' }],
    },
  ],
  plugins: [
    wordpressMedia({
      endpoint: process.env.WP_MEDIA_URL!,
      username: process.env.WP_MEDIA_USERNAME!,
      applicationPassword: process.env.WP_MEDIA_APPLICATION_PASSWORD!,
      collection: 'media',
      upload: {
        enabled: true,
        timeout: 30_000,
        retryAttempts: 2,
      },
      delete: {
        enabled: true,
        force: true,
        continueOnError: false,
      },
      sync: {
        enabled: true,
        importExisting: true,
        updateExisting: true,
        perPage: 50,
      },
      logging: {
        enabled: true,
        level: 'info',
      },
    }),
  ],
})
```

### Schema Fields Added

The plugin adds a nested `wordpress` group field to your target Media collection:

```ts
wordpress: {
  attachmentId: number // unique, indexed
  url: string
  filename: string
  mimeType: string
  slug?: string
  date?: string
  altText?: string
  caption?: string
  description?: string
  sizes?: {
    thumbnail?: string
    medium?: string
    mediumLarge?: string
    large?: string
    full?: string
  }
  syncedAt?: string
}
```

> When `enabled: false`, the `wordpress` field group is still registered to keep database schemas and migrations consistent, while runtime hooks, endpoints, and WordPress API calls are skipped.

---

## Workflows

### Upload Workflow

1. Payload receives the uploaded file (`req.file`).
2. Plugin disables local storage (`disableLocalStorage: true`) so files are not written to disk.
3. File is validated (sanitized filename, MIME type check / optional allowlist).
4. Raw binary (`Buffer` or `ReadableStream` when `tempFilePath` is used) is sent to `POST /wp-json/wp/v2/media`.
5. WordPress response metadata (including generated image sizes and `source_url`) is saved to Payload.
6. Payload `afterRead` ensures `doc.url` and `doc.thumbnailURL` always return the canonical public WordPress URLs.

### Replace Workflow

The standard WordPress REST API (`POST /wp-json/wp/v2/media/{id}`) updates attachment metadata only and does **not** replace the underlying binary file in-place.

To safely avoid data loss and orphaned attachments, replacement performs:

1. Reads existing metadata from the previous attachment (if overrides were not provided).
2. Uploads the new binary file first (so failures never destroy the existing file).
3. Applies preserved metadata onto the new attachment.
4. Deletes the previous WordPress attachment (when `delete.enabled` is `true`). If deleting the previous attachment fails, a warning is logged with the attachment ID and the new attachment is returned.

### Delete Workflow

When a Payload media document is deleted:

- Plugin executes `DELETE /wp-json/wp/v2/media/{id}?force=true` (controlled by `delete.force`).
- If remote deletion fails:
  - The error is always logged.
  - When `delete.continueOnError` is `false` (default), `WordPressDeleteError` is thrown so deletion fails loudly (and rolls back inside DB transactions).
  - When `delete.continueOnError` is `true`, local deletion proceeds.

### Sync Workflow (Existing WordPress Media)

Run programmatically:

```ts
import { syncWordPressMedia } from '@zoro-dev/payload-wordpress-media'

const result = await syncWordPressMedia({
  payload,
  options: {
    importExisting: true,
    updateExisting: true,
    perPage: 50,
  },
})

console.log(result) // { imported, updated, skipped, failed, total, errors }
```

Or trigger via the authenticated admin API endpoint:

```http
POST /api/wordpress-media/sync
```

Or run via Payload's configured bin script:

```bash
payload wordpress-media:sync
```

Sync uses `wordpress.attachmentId` as its primary key, so running sync multiple times never creates duplicates.

### Connection Test

```ts
import { testWordPressConnection } from '@zoro-dev/payload-wordpress-media'

const status = await testWordPressConnection({
  endpoint: process.env.WP_MEDIA_URL!,
  username: process.env.WP_MEDIA_USERNAME!,
  applicationPassword: process.env.WP_MEDIA_APPLICATION_PASSWORD!,
})
```

Returns:

```json
{
  "success": true,
  "wordpressVersion": "6.7.2",
  "username": "payload-media",
  "canUpload": true,
  "canDelete": true
}
```

### Orphan Detection (Read-Only)

```ts
import { findOrphanedWordPressMedia } from '@zoro-dev/payload-wordpress-media'

const report = await findOrphanedWordPressMedia({ payload })
// { totalWordPress, totalPayload, linkedCount, orphaned: WordPressMediaItem[] }
```

Never deletes orphaned attachments automatically.

---

## Next.js 16 Configuration

Load media directly from WordPress using `next/image`:

```tsx
import Image from 'next/image'

<Image
  src={media.wordpress.url}
  width={media.width}
  height={media.height}
  alt={media.wordpress.altText || media.alt || ''}
/>
```

Allow your WordPress hostname in `next.config.ts`:

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'media.example.com',
      },
    ],
  },
}

export default nextConfig
```

---

## Admin UI & Endpoints

The plugin registers a dashboard status widget (`@zoro-dev/payload-wordpress-media/rsc#MediaSettings`) showing status, endpoint URL, authenticated username, upload/delete state, last sync timestamp, **Test Connection**, and **Sync Media** buttons. Application Passwords are never sent to the browser.

Endpoints (require authenticated user by default, customizable via `admin.access`):

- `GET /api/wordpress-media/status`
- `POST /api/wordpress-media/test-connection`
- `POST /api/wordpress-media/sync`

To register the component in your Payload app's import map:

```bash
payload generate:importmap
```

---

## Troubleshooting

| Issue | Likely Cause & Resolution |
| --- | --- |
| **401 Unauthorized** | Invalid username or Application Password, or the web server stripped the `Authorization` header (`CGIPassAuth On` on Apache). |
| **403 Forbidden** | User lacks `upload_files` / `delete_posts` / `delete_others_posts` capabilities, or a WAF/security plugin is blocking REST writes. |
| **413 Payload Too Large** | File exceeds `upload_max_filesize`, `post_max_size`, or nginx `client_max_body_size` on the WordPress server. |
| **429 Too Many Requests** | Rate limiter triggered. The client automatically retries with exponential backoff and respects `Retry-After`. |
| **500 / 502 / 503 / 504** | WordPress/PHP error or temporary outage. Check WordPress debug logs; transient errors are retried up to `upload.retryAttempts`. |
| **Timeout** | Increase `upload.timeout` (default `30000` ms) for large video/PDF uploads. |
| **REST API disabled** | Security plugin disabled `/wp-json/wp/v2`. Allow access for authenticated requests. |
| **HTTP rejected in production** | HTTPS is enforced when `NODE_ENV=production`. Use HTTPS or explicitly set `security.allowInsecureHttp: true` (not recommended). |

---

## Security Notes

- All WordPress requests execute server-side only.
- Credentials are never stored in Payload documents, returned by API endpoints, or rendered in client components.
- The structured logger redacts `Authorization` headers, `Basic` tokens, and configured passwords.
- Endpoint validation blocks malformed URLs, embedded URL credentials, unsupported schemes, and cloud metadata SSRF targets (`169.254.169.254`, `metadata.google.internal`).
- Filenames are sanitized to prevent directory traversal and `Content-Disposition` header injection.

---

## Development & Scripts

```bash
npm run typecheck   # Strict TypeScript check
npm run lint        # ESLint
npm test            # Vitest unit & plugin tests
npm run build       # Build dist/ (declarations + SWC JS)
```

---

## License

MIT
