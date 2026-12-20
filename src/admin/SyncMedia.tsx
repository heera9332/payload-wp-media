'use client'

import { useConfig } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useCallback, useState } from 'react'

import type { SyncWordPressMediaResult } from '../types.js'

import { API_ROUTES } from '../constants.js'

interface SyncMediaProps {
  onComplete?: (result: Omit<SyncWordPressMediaResult, 'errors'>) => void
}

export const SyncMedia = ({ onComplete }: SyncMediaProps) => {
  const { config } = useConfig()
  const [syncing, setSyncing] = useState(false)
  const [result, setResult] = useState<null | Omit<SyncWordPressMediaResult, 'errors'>>(null)
  const [error, setError] = useState<null | string>(null)

  const handleSync = useCallback(async () => {
    setSyncing(true)
    setError(null)
    try {
      const url = formatAdminURL({
        apiRoute: config.routes.api,
        path: API_ROUTES.sync,
      })
      const response = await fetch(url, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      })
      const data = (await response.json()) as {
        error?: string
      } & Partial<SyncWordPressMediaResult>
      if (!response.ok) {
        setError(data.error || `Sync failed (HTTP ${response.status})`)
        return
      }
      const summary = {
        failed: data.failed ?? 0,
        imported: data.imported ?? 0,
        skipped: data.skipped ?? 0,
        total: data.total ?? 0,
        updated: data.updated ?? 0,
      }
      setResult(summary)
      onComplete?.(summary)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync request failed.')
    } finally {
      setSyncing(false)
    }
  }, [config.routes.api, onComplete])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <button
        disabled={syncing}
        onClick={handleSync}
        style={{
          background: 'var(--theme-elevation-100)',
          border: '1px solid var(--theme-elevation-300)',
          borderRadius: '4px',
          color: 'var(--theme-text)',
          cursor: syncing ? 'not-allowed' : 'pointer',
          fontSize: '13px',
          padding: '6px 12px',
          width: 'fit-content',
        }}
        type="button"
      >
        {syncing ? 'Syncing...' : 'Sync Media'}
      </button>

      {error && (
        <div style={{ color: 'var(--theme-error-500)', fontSize: '12px' }}>{error}</div>
      )}

      {result && (
        <div style={{ color: 'var(--theme-elevation-700)', fontSize: '12px' }}>
          Imported: {result.imported} · Updated: {result.updated} · Skipped: {result.skipped} ·
          Failed: {result.failed}
        </div>
      )}
    </div>
  )
}
