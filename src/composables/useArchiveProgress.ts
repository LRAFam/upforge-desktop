/** Live cloud-save progress per recording ("Compressing 34%" → "Uploading 12%"), shared by every row. */
import { reactive } from 'vue'

export interface ArchiveProgress { stage: 'preparing' | 'uploading'; percent: number | null }

const byRecording = reactive<Record<string, ArchiveProgress>>({})
let listening = false

export function useArchiveProgress(): Record<string, ArchiveProgress> {
  if (!listening && typeof window !== 'undefined' && window.api?.on) {
    listening = true
    window.api.on('recordings:archive-progress', (...args: unknown[]) => {
      const p = args[0] as { recordingId?: string; stage?: ArchiveProgress['stage']; percent?: number | null } | undefined
      if (!p?.recordingId || (p.stage !== 'preparing' && p.stage !== 'uploading')) return
      byRecording[p.recordingId] = { stage: p.stage, percent: p.percent ?? null }
    })
  }
  return byRecording
}
