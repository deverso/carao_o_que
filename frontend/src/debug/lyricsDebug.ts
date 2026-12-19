// DEBUG TEMPORÁRIO: remover a pasta src/debug e o <LyricsDebug> em Preview.tsx.
import type { Lyrics } from '../api/types'

export interface SourceInfo {
  lrclib_id: number | null
  track_name: string | null
  artist_name: string | null
  album_name: string | null
  duration_s: number | null
  synced: boolean
}

export interface DebugCandidate extends SourceInfo {
  preview: string | null
}

export interface LyricsDebugInfo {
  query_artist: string | null
  query_title: string
  video_duration_s: number | null
  source: string
  used: SourceInfo | null
  candidates: DebugCandidate[]
  error: string | null
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
  return (await response.json()) as T
}

export function getLyricsDebug(videoId: string): Promise<LyricsDebugInfo> {
  return call(`/api/debug/tracks/${encodeURIComponent(videoId)}/lyrics`)
}

export function chooseLrclibCandidate(videoId: string, lrclibId: number): Promise<Lyrics> {
  return call(`/api/debug/tracks/${encodeURIComponent(videoId)}/lyrics/lrclib/${lrclibId}`, {
    method: 'PUT',
  })
}
