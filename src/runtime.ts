import type { Payload } from 'payload'

import type { WordPressStorageAdapter } from './storage/adapter.js'
import type {
  ResolvedWordPressMediaOptions,
  SyncWordPressMediaResult,
} from './types.js'
import type { PluginLogger } from './utils/logger.js'
import type { WordPressClient } from './wordpress/client.js'

export interface WordPressMediaRuntime {
  adapter: WordPressStorageAdapter
  client: WordPressClient
  lastSync?: {
    completedAt: string
    result: Omit<SyncWordPressMediaResult, 'errors'>
  }
  logger: PluginLogger
  options: ResolvedWordPressMediaOptions
}

const runtimeRegistry = new WeakMap<Payload, WordPressMediaRuntime>()
let latestRuntime: undefined | WordPressMediaRuntime

export function registerRuntime(payload: Payload, runtime: WordPressMediaRuntime): void {
  runtimeRegistry.set(payload, runtime)
  latestRuntime = runtime
}

export function getRuntime(payload?: Payload): undefined | WordPressMediaRuntime {
  if (payload) {
    const found = runtimeRegistry.get(payload)
    if (found) {
      return found
    }
  }
  return latestRuntime
}

export function clearRuntime(payload?: Payload): void {
  if (payload) {
    runtimeRegistry.delete(payload)
  } else {
    latestRuntime = undefined
  }
}
