/** Warm-up playlists (Practice) and the coach's "Send a playlist" (Students). Thin wrappers over ../drill-playlists. */
import type { IpcMain } from 'electron'
import type { AxiosInstance } from 'axios'
import {
  assignPlaylist,
  coachStudentTraining,
  finishAssignedPlaylist,
  listPlaylists,
  lookupPlaylist,
  removePlaylist,
  savePlaylist,
} from '../drill-playlists'

export function registerDrillPlaylistsIpc(ipcMain: IpcMain, auth: { getApi(): AxiosInstance; getToken(): string | null }): void {
  ipcMain.handle('playlists:list', () => listPlaylists(auth.getApi(), auth.getToken()))
  ipcMain.handle('playlists:save', (_e, payload: unknown) => savePlaylist(auth.getApi(), auth.getToken(), payload))
  ipcMain.handle('playlists:remove', (_e, id: unknown) => removePlaylist(auth.getApi(), auth.getToken(), id))
  ipcMain.handle('playlists:lookup', (_e, code: unknown) => lookupPlaylist(auth.getApi(), auth.getToken(), code))
  ipcMain.handle('playlists:finish-assigned', (_e, payload: { id?: unknown; outcome?: unknown }) =>
    finishAssignedPlaylist(auth.getApi(), auth.getToken(), payload?.id, payload?.outcome))
  ipcMain.handle('coach:get-student-training', (_e, studentId: unknown) => coachStudentTraining(auth.getApi(), auth.getToken(), studentId))
  ipcMain.handle('coach:assign-playlist', (_e, payload: unknown) => assignPlaylist(auth.getApi(), auth.getToken(), payload))
}
