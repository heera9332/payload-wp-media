import type { ServerComponentProps } from 'payload'

import type { WordPressMediaStatus } from '../types.js'

import { getRuntime } from '../runtime.js'
import { ConnectionStatus } from './ConnectionStatus.js'

/**
 * React Server Component rendered on the Payload dashboard.
 * Never passes the WordPress Application Password or Authorization header to the client.
 */
export const MediaSettings = ({ payload }: ServerComponentProps) => {
  const runtime = getRuntime(payload)

  const initialStatus: null | WordPressMediaStatus = runtime
    ? {
        authenticatedUser: runtime.options.username,
        collection: runtime.options.collection,
        deleteEnabled: runtime.options.delete.enabled,
        enabled: runtime.options.enabled,
        endpoint: runtime.options.endpoint,
        lastSync: runtime.lastSync,
        syncEnabled: runtime.options.sync.enabled,
        uploadEnabled: runtime.options.upload.enabled,
      }
    : null

  return <ConnectionStatus initialStatus={initialStatus} />
}
