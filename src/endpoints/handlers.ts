import type { Endpoint, PayloadRequest } from 'payload'

import type { WordPressMediaStatus } from '../types.js'

import { API_ROUTES } from '../constants.js'
import { getRuntime } from '../runtime.js'
import { syncWordPressMedia } from '../sync/import.js'

async function isAuthorized(
  req: PayloadRequest,
  customAccess?: (req: PayloadRequest) => boolean | Promise<boolean>,
): Promise<boolean> {
  if (customAccess) {
    return Boolean(await customAccess(req))
  }
  return Boolean(req.user)
}

function unauthorizedResponse(): Response {
  return Response.json({ error: 'Unauthorized' }, { status: 401 })
}

function notInitializedResponse(): Response {
  return Response.json(
    { error: 'WordPress Media Storage plugin is not initialized or is disabled.' },
    { status: 503 },
  )
}

export function buildStatusResponse(req: PayloadRequest): null | WordPressMediaStatus {
  const runtime = getRuntime(req.payload)
  if (!runtime) {
    return null
  }

  return {
    authenticatedUser: runtime.options.username,
    collection: runtime.options.collection,
    deleteEnabled: runtime.options.delete.enabled,
    enabled: runtime.options.enabled,
    endpoint: runtime.options.endpoint,
    lastSync: runtime.lastSync,
    syncEnabled: runtime.options.sync.enabled,
    uploadEnabled: runtime.options.upload.enabled,
  }
}

export function createWordPressMediaEndpoints(
  customAccess?: (req: PayloadRequest) => boolean | Promise<boolean>,
): Endpoint[] {
  const statusEndpoint: Endpoint = {
    handler: async (req) => {
      if (!(await isAuthorized(req, customAccess))) {
        return unauthorizedResponse()
      }

      const status = buildStatusResponse(req)
      if (!status) {
        return notInitializedResponse()
      }

      return Response.json(status)
    },
    method: 'get',
    path: API_ROUTES.status,
  }

  const testConnectionEndpoint: Endpoint = {
    handler: async (req) => {
      if (!(await isAuthorized(req, customAccess))) {
        return unauthorizedResponse()
      }

      const runtime = getRuntime(req.payload)
      if (!runtime) {
        return notInitializedResponse()
      }

      const result = await runtime.client.testConnection()
      return Response.json(result, { status: result.success ? 200 : 502 })
    },
    method: 'post',
    path: API_ROUTES.testConnection,
  }

  const syncEndpoint: Endpoint = {
    handler: async (req) => {
      if (!(await isAuthorized(req, customAccess))) {
        return unauthorizedResponse()
      }

      const runtime = getRuntime(req.payload)
      if (!runtime) {
        return notInitializedResponse()
      }

      if (!runtime.options.sync.enabled) {
        return Response.json(
          { error: 'WordPress media sync is disabled in plugin configuration.' },
          { status: 403 },
        )
      }

      let body: Record<string, unknown> = {}
      try {
        if (req.json) {
          const parsed = await req.json()
          if (parsed && typeof parsed === 'object') {
            body = parsed as Record<string, unknown>
          }
        }
      } catch {
        // Empty body is valid — fall back to configured defaults
      }

      try {
        const result = await syncWordPressMedia({
          options: {
            importExisting:
              typeof body.importExisting === 'boolean' ? body.importExisting : undefined,
            perPage: typeof body.perPage === 'number' ? body.perPage : undefined,
            updateExisting:
              typeof body.updateExisting === 'boolean' ? body.updateExisting : undefined,
          },
          payload: req.payload,
        })

        return Response.json({
          failed: result.failed,
          imported: result.imported,
          skipped: result.skipped,
          total: result.total,
          updated: result.updated,
          ...(result.errors.length > 0 ? { errors: result.errors } : {}),
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'WordPress sync failed.'
        runtime.logger.error(`Sync endpoint error: ${message}`)
        return Response.json({ error: message }, { status: 500 })
      }
    },
    method: 'post',
    path: API_ROUTES.sync,
  }

  return [statusEndpoint, testConnectionEndpoint, syncEndpoint]
}
