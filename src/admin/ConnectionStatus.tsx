'use client'

import { useConfig } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import { useCallback, useState } from 'react'

import type {
  SyncWordPressMediaResult,
  WordPressConnectionTestResult,
  WordPressMediaStatus,
} from '../types.js'

import { API_ROUTES } from '../constants.js'
import { SyncMedia } from './SyncMedia.js'

export interface ConnectionStatusProps {
  initialStatus?: null | WordPressMediaStatus
}

export const ConnectionStatus = ({ initialStatus }: ConnectionStatusProps) => {
  const { config } = useConfig()
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<null | WordPressConnectionTestResult>(null)
  const [lastSyncAt, setLastSyncAt] = useState<string | undefined>(
    initialStatus?.lastSync?.completedAt,
  )

  const handleTestConnection = useCallback(async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const url = formatAdminURL({
        apiRoute: config.routes.api,
        path: API_ROUTES.testConnection,
      })
      const response = await fetch(url, {
        credentials: 'include',
        method: 'POST',
      })
      const data = (await response.json()) as WordPressConnectionTestResult
      setTestResult(data)
    } catch (err) {
      setTestResult({
        canDelete: false,
        canUpload: false,
        error: err instanceof Error ? err.message : 'Connection test failed.',
        success: false,
      })
    } finally {
      setTesting(false)
    }
  }, [config.routes.api])

  const handleSyncComplete = useCallback((_summary: Omit<SyncWordPressMediaResult, 'errors'>) => {
    setLastSyncAt(new Date().toISOString())
  }, [])

  const statusLabel = testResult
    ? testResult.success
      ? 'Connected'
      : 'Disconnected'
    : initialStatus?.enabled
      ? 'Configured'
      : 'Disabled'

  return (
    <div
      style={{
        background: 'var(--theme-elevation-50)',
        border: '1px solid var(--theme-elevation-200)',
        borderRadius: '6px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        marginBottom: '20px',
        padding: '16px',
      }}
    >
      <div style={{ alignItems: 'center', display: 'flex', justifyContent: 'space-between' }}>
        <strong style={{ fontSize: '15px' }}>WordPress Media Storage</strong>
        <span
          style={{
            color:
              testResult?.success === false
                ? 'var(--theme-error-500)'
                : testResult?.success
                  ? 'var(--theme-success-500)'
                  : 'var(--theme-elevation-700)',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          Status: {statusLabel}
        </span>
      </div>

      {initialStatus && (
        <div
          style={{
            display: 'grid',
            fontSize: '13px',
            gap: '6px 16px',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          }}
        >
          <div>
            <strong>WordPress URL:</strong> {initialStatus.endpoint}
          </div>
          <div>
            <strong>Authenticated User:</strong> {initialStatus.authenticatedUser}
          </div>
          <div>
            <strong>Upload:</strong> {initialStatus.uploadEnabled ? 'Enabled' : 'Disabled'}
          </div>
          <div>
            <strong>Delete:</strong> {initialStatus.deleteEnabled ? 'Enabled' : 'Disabled'}
          </div>
          <div>
            <strong>Collection:</strong> {initialStatus.collection}
          </div>
          <div>
            <strong>Last Sync:</strong> {lastSyncAt || 'Never'}
          </div>
        </div>
      )}

      <div style={{ alignItems: 'flex-start', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
        <button
          disabled={testing}
          onClick={handleTestConnection}
          style={{
            background: 'var(--theme-elevation-100)',
            border: '1px solid var(--theme-elevation-300)',
            borderRadius: '4px',
            color: 'var(--theme-text)',
            cursor: testing ? 'not-allowed' : 'pointer',
            fontSize: '13px',
            padding: '6px 12px',
          }}
          type="button"
        >
          {testing ? 'Testing...' : 'Test Connection'}
        </button>

        {initialStatus?.syncEnabled !== false && <SyncMedia onComplete={handleSyncComplete} />}
      </div>

      {testResult && (
        <div
          style={{
            color: testResult.success ? 'var(--theme-success-500)' : 'var(--theme-error-500)',
            fontSize: '12px',
          }}
        >
          {testResult.success
            ? `Connected as ${testResult.username} (WP ${testResult.wordpressVersion}) — Upload: ${testResult.canUpload ? 'Yes' : 'No'}, Delete: ${testResult.canDelete ? 'Yes' : 'No'}`
            : testResult.error || 'Connection test failed.'}
        </div>
      )}
    </div>
  )
}
