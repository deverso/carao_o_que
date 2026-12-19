// Espelho de backend/app/models.py. Alterou um lado, altere o outro e os testes.

export type JobStatus = 'queued' | 'downloading' | 'separating' | 'ready' | 'error'

export interface TrackMetadata {
  video_id: string
  title: string
  artist: string | null
  track: string | null
  channel: string | null
  duration_s: number | null
  source_url: string
}

export interface TrackStatus {
  video_id: string
  status: JobStatus
  progress: number | null
  message: string | null
  error: string | null
  cached: boolean
  metadata: TrackMetadata | null
  audio_url: string | null
  cover_url: string | null
}

export interface LyricLine {
  time_ms: number | null
  text: string
}

export type LyricsSource = 'lrclib' | 'manual' | 'none'

export interface Lyrics {
  video_id: string
  source: LyricsSource
  synced: boolean
  offset_ms: number
  lines: LyricLine[]
  raw: string | null
}

export interface ToolStatus {
  available: boolean
  version: string | null
  path: string | null
  detail: string | null
}

export interface SeparationStatus {
  demucs_available: boolean
  torch_available: boolean
  device: string | null
  gpu_name: string | null
  detail: string | null
}

export interface HealthResponse {
  status: 'ok' | 'degraded'
  version: string
  yt_dlp: ToolStatus
  ffmpeg: ToolStatus
  separation: SeparationStatus
  cache_dir: string
}

export interface SearchResult {
  video_id: string
  title: string
  channel: string | null
  duration_s: number | null
  thumbnail_url: string
  source_url: string
}

export interface SearchResponse {
  query: string
  results: SearchResult[]
}

export interface NetworkInfo {
  lan_ip: string | null
}
