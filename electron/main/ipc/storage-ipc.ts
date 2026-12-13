/**
 * storage-ipc.ts
 * IPC handlers for local/cloud storage management: usage breakdown, estimates,
 * orphan purging, cloud-backed cleanup, and bulk upload of pending recordings.
 *
 * Extracted from index.ts. Runtime state (windows, stores, save path) is passed
 * in via the deps object so this module stays free of module-level singletons.
 */

import type { BrowserWindow, IpcMain } from 'electron'
import { backgroundWork } from '../background-work'
import log from 'electron-log'
import fs from 'fs'
import type { AuthManager } from '../auth-manager'
import type { SettingsManager } from '../settings-manager'
import type { RecordingsStore } from '../recordings-store'
import type { MatchData } from '../riot-types'
import { UpgradeRequiredError } from '../errors'
import { snapshotAccountOwner } from '../account-scope'
import {
  getStorageBreakdown,
  purgeCloudBackedLocals,
  buildStorageUsage,
  purgeUntrackedRecordingFiles,
  listFreeUpCandidates,
} from '../storage-cleanup'
import { buildStorageEstimate } from '../storage-stats'
import { COACHING_RECORDING } from '../recording-preset'

export interface StorageIpcDeps {
  recordingsStore: RecordingsStore
  authManager: AuthManager
  settingsManager: SettingsManager | undefined
  getMainWindow: () => BrowserWindow | null
  getActiveUserId: () => number | null
  linkedRiotFromAuth: () => { name: string; tag: string } | null
  recordingSavePath: () => string
  logActivity: (message: string) => void
  doUploadArchiveOnly: (
    recordingId: string | null,
    videoPath: string,
    riotName: string,
    riotTag: string,
    game: string,
    map: string | null,
    agent: string | null,
    timeline: MatchData | null,
    targetWindow: BrowserWindow,
    deleteLocalAfterUpload?: boolean,
  ) => Promise<{ archiveId: string | null; lastError: { message: string; title: string; hint: string | null; failureCode?: string } | null }>
}

export function setupStorageHandlers(ipcMain: IpcMain, deps: StorageIpcDeps): void {
  const {
    recordingsStore,
    authManager,
    settingsManager,
    getMainWindow,
    getActiveUserId,
    linkedRiotFromAuth,
    recordingSavePath,
    logActivity,
    doUploadArchiveOnly,
  } = deps

  let bulkPendingUploadRunning = false

  ipcMain.handle('storage:get-breakdown', () => {
    return getStorageBreakdown(
      recordingsStore,
      linkedRiotFromAuth(),
      recordingSavePath(),
    )
  })

  ipcMain.handle('storage:free-up-candidates', () => {
    return listFreeUpCandidates(recordingsStore, linkedRiotFromAuth())
  })

  ipcMain.handle('storage:get-usage', async () => {
    const savePath = recordingSavePath()
    return buildStorageUsage(savePath, getActiveUserId(), recordingsStore)
  })

  ipcMain.handle('storage:get-estimate', () => {
    const savePath = recordingSavePath()
    const settings = settingsManager?.get()
    if (!settings) {
      return buildStorageEstimate(savePath, {
        recordingPreset: 'coaching',
        recordingBitrate: COACHING_RECORDING.bitrate,
        fullMatchRecording: true,
      })
    }
    return buildStorageEstimate(savePath, settings)
  })

  ipcMain.handle('storage:purge-orphans', () => {
    const result = purgeUntrackedRecordingFiles(recordingsStore, recordingSavePath())
    const mainWindow = getMainWindow()
    mainWindow?.webContents.send('recordings:updated')
    mainWindow?.webContents.send('dashboard:refresh')
    return result
  })

  ipcMain.handle('storage:purge-cloud-backed', async () => {
    const result = await purgeCloudBackedLocals(
      recordingsStore,
      authManager,
      linkedRiotFromAuth(),
    )
    const mainWindow = getMainWindow()
    mainWindow?.webContents.send('recordings:updated')
    mainWindow?.webContents.send('dashboard:refresh')
    return result
  })

  ipcMain.handle('storage:upload-pending', async () => {
    if (bulkPendingUploadRunning) {
      return { ok: false as const, error: 'Upload already in progress' }
    }
    const mainWindow = getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { ok: false as const, error: 'App window unavailable' }
    }

    const pending = recordingsStore.getPending(linkedRiotFromAuth()).filter((rec) =>
      !rec.clipsOnly && !rec.fileFinalizing && !rec.analysed && !rec.archiveId && !rec.cloudArchived
      && !rec.jobId && rec.analysisId == null
      && rec.pipelineStatus !== 'uploading' && rec.pipelineStatus !== 'analysing'
      && rec.path && fs.existsSync(rec.path),
    )
    if (pending.length === 0) {
      return { ok: true as const, uploaded: 0, failed: 0, stoppedEarly: false }
    }

    bulkPendingUploadRunning = true
    const user = authManager.getUser()
    // These rows belong to the account signed in now; stop if it signs out or switches.
    const owner = snapshotAccountOwner(getActiveUserId)
    let uploaded = 0
    let failed = 0
    let stoppedEarly = false
    let stopReason: string | undefined
    let current = 0
    let paused = backgroundWork.blocked
    const publishProgress = () => {
      if (!mainWindow.isDestroyed()) mainWindow.webContents.send('storage:upload-progress', {
        current, total: pending.length, paused,
      })
    }
    const pauseStatusTimer = setInterval(() => {
      if (paused === backgroundWork.blocked) return
      paused = backgroundWork.blocked
      publishProgress()
    }, 250)

    try {
      for (let i = 0; i < pending.length; i++) {
        const rec = pending[i]!
        if (!owner.stillOwned()) {
          stoppedEarly = true
          stopReason = 'Signed out — remaining recordings were not saved'
          break
        }
        current = i + 1
        paused = backgroundWork.blocked
        mainWindow.webContents.send('storage:upload-progress', {
          current: i + 1,
          total: pending.length,
          map: rec.map,
          agent: rec.agent,
          paused,
        })
        logActivity(`Uploading pending recording ${i + 1}/${pending.length}${rec.map ? ` (${rec.map})` : ''}…`)

        try {
          const { archiveId, lastError } = await doUploadArchiveOnly(
            rec.id,
            rec.path,
            rec.riotName || user?.riot_name || '',
            rec.riotTag || user?.riot_tag || '',
            rec.game,
            rec.map,
            rec.agent,
            rec.timeline,
            mainWindow,
            false,
          )
          if (archiveId) {
            uploaded++
          } else {
            failed++
            if (/archive.limit.reached|archive_limit_reached/i.test(`${lastError?.failureCode ?? ''} ${lastError?.message ?? ''}`)) {
              stoppedEarly = true
              stopReason = lastError?.message ?? 'Cloud storage limit reached'
              break
            }
          }
        } catch (err) {
          const isUpgrade = err instanceof UpgradeRequiredError
            || (err instanceof Error && /archive.limit.reached|archive_limit_reached|analysis.limit.reached/i.test(err.message))
          if (isUpgrade) {
            stoppedEarly = true
            stopReason = err instanceof Error ? err.message : 'Cloud storage limit reached'
            break
          }
          failed++
          log.warn('[StorageUpload] Pending archive failed:', err)
        }
      }
    } finally {
      clearInterval(pauseStatusTimer)
      bulkPendingUploadRunning = false
      const win = getMainWindow()
      win?.webContents.send('storage:upload-progress', null)
      win?.webContents.send('recordings:updated')
      win?.webContents.send('dashboard:refresh')
    }

    if (uploaded > 0) {
      logActivity(`Saved ${uploaded} recording(s) to cloud — local copies kept`)
    }

    return { ok: true as const, uploaded, failed, stoppedEarly, stopReason }
  })
}
