import { type BinScript, getPayload } from 'payload'

import { syncWordPressMedia } from './import.js'

/**
 * Payload CLI bin script for `payload wordpress-media:sync`.
 */
export const script: BinScript = async (config) => {
  const payload = await getPayload({ config })
  try {
    const result = await syncWordPressMedia({ payload })
    payload.logger.info(
      `[Payload WordPress Media] Sync finished — imported: ${result.imported}, updated: ${result.updated}, skipped: ${result.skipped}, failed: ${result.failed}`,
    )
    if (result.failed > 0) {
      process.exitCode = 1
    }
  } finally {
    await payload.destroy()
  }
}
