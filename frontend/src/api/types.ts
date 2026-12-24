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
  /** "separate": separa a voz e mostra a letra; "video": já é karaokê, toca o vídeo. */
  kind?: TrackKind
}

export type TrackKind = 'separate' | 'video'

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
  /** Vídeo de karaokê pronto (kind "video"): toca no lugar do instrumental. */
  video_url?: string | null
}

export interface SearchResult {
  video_id: string
  title: string
  channel: string | null
  duration_s: number | null
  thumbnail_url: string | null
  /** Já processada: entra na fila pronta para tocar. */
  cached: boolean
}

export interface SearchResponse {
  query: string
  /** Faixas do cache que batem com a busca (todas, se a busca for vazia). */
  cached: SearchResult[]
  /** Resultados do YouTube, sem repetir os de `cached`. */
  youtube: SearchResult[]
  youtube_error: string | null
}

export interface LyricWord {
  text: string
  start_ms: number
  end_ms: number
}

export interface LyricLine {
  time_ms: number | null
  text: string
  /** Tempos por palavra na escala do LRC; null em letras sem sincronia. */
  words?: LyricWord[] | null
}

export type LyricsSource = 'lrclib' | 'manual' | 'none'

export interface Lyrics {
  video_id: string
  source: LyricsSource
  synced: boolean
  offset_ms: number
  lines: LyricLine[]
  raw: string | null
  /** Offset sugerido pela detecção de voz (positivo adianta a letra). */
  auto_offset_ms: number | null
  auto_offset_confidence: number | null
  /** Origem dos tempos por palavra; "aligning" = alinhamento preciso em andamento. */
  word_timing?: 'aligned' | 'aligning' | 'voice' | 'estimate' | null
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

export interface LyricsOption {
  lrclib_id: number | null
  track_name: string | null
  artist_name: string | null
  album_name: string | null
  duration_s: number | null
  synced: boolean
  preview: string | null
  /** Diferença de duração para o vídeo, em segundos. */
  delta_s: number | null
  /** A que mais bate com a voz (ou, sem essa comparação, a de duração mais próxima). */
  best: boolean
  /** Nota da comparação com a voz (0 é o máximo; perto de -1 a -3 é bom). */
  match_score?: number | null
  selected: boolean
}

export interface LyricsOptions {
  video_id: string
  video_duration_s: number | null
  query: string
  options: LyricsOption[]
  error: string | null
}

export interface NetworkInfo {
  lan_ip: string | null
}

/** Item da fila compartilhada (backend), igual em todos os aparelhos. */
export interface QueueEntry {
  video_id: string
  url: string
  added_at: number
  /** Quem pediu a música pelo celular (perfil); ausente/null se veio do PC. */
  participant_id?: string | null
  track: TrackStatus | null
  /** Letra da faixa pronta; null enquanto ela não está pronta. A fila do PC pula "missing",
   * "aligning" e "align_failed". */
  lyrics_status?: LyricsStatus | null
}

/**
 * "found": tem letra; "missing": o LRCLIB não achou (alguém precisa pesquisar);
 * "pending": ainda buscando; "aligning": letra colada sem tempos sendo alinhada à voz em
 * segundo plano; "align_failed": o alinhamento falhou (precisa de outra letra);
 * "not_needed": vídeo de karaokê.
 */
export type LyricsStatus =
  'found' | 'missing' | 'pending' | 'aligning' | 'align_failed' | 'not_needed'

export interface QueueResponse {
  /** Cresce a cada mudança na fila. */
  version: number
  items: QueueEntry[]
}

/** O que o player do PC está tocando (PUT /api/playback). */
export interface PlaybackReport {
  video_id: string | null
  position_s: number
  playing: boolean
  /** Offset total da letra no PC (automático + ajuste manual). */
  offset_ms: number
}

/** GET /api/playback: posição já adiantada até o momento da resposta. */
export interface PlaybackState extends PlaybackReport {
  /** False quando o PC parou de mandar notícias. */
  live: boolean
}

/** Perfil de quem entrou pelo celular (nome + selfie). */
export interface Participant {
  id: string
  name: string
  created_at: number
  updated_at: number
  photo_url: string | null
}

/** Nivelamento automático da música e da voz (GET /api/tracks/{id}/loudness). */
export interface TrackLoudness {
  target_lufs: number
  measured_lufs: number | null
  /** Ganho do instrumental (ou do vídeo de karaokê), em dB. */
  gain_db: number
  /** Voz original em relação ao instrumental, em dB. */
  voice_ratio_db: number
  /** Loudness que a voz do microfone deve ter na saída. */
  voice_target_lufs: number
  source: 'instrumental' | 'video'
  ratio_source: 'original' | 'average' | 'default'
}

/** Melodia da voz original (GET /api/tracks/{id}/melody): nota MIDI por quadro, null sem voz. */
export interface Melody {
  hop_ms: number
  notes: (number | null)[]
}

export interface ScoreEntry {
  id: string
  video_id: string
  title: string
  participant_id: string | null
  score: number
  created_at: number
}

/** Linha do ranking da sessão: a melhor nota de cada participante. */
export interface RankingEntry {
  position: number
  entry_id: string
  participant_id: string | null
  name: string
  photo_url: string | null
  score: number
  title: string
}

export interface ScoreResult {
  entry: ScoreEntry
  position: number
  ranking: RankingEntry[]
}

/** Aparelho de som visto pelo retorno de voz nativo (WASAPI no Windows). */
export interface VoiceDevice {
  name: string
  inputs: number
  outputs: number
  sample_rate: number
  default_input: boolean
  default_output: boolean
}

export interface VoiceDevices {
  available: boolean
  reason: string | null
  hostapi: string | null
  devices: VoiceDevice[]
}

/** Uma entrada do aparelho no modo nativo (interface de 2 canais: Mic 1 = esquerdo). */
export interface VoiceInput {
  on: boolean
  gain_db: number
}

export interface VoiceParams {
  preset: 'off' | 'light' | 'studio' | 'stage'
  compressor: boolean
  auto_target_db: number | null
  trim_db: number
  tune: boolean
  tune_strength: number
  /** Entradas somadas na voz, na ordem dos canais (no máximo 2). */
  inputs: VoiceInput[]
}

export interface VoiceStart {
  input_device: string | null
  output_device: string | null
  exclusive_input: boolean
  exclusive_output: boolean
  block_size: number
  params: VoiceParams
}

export interface VoiceLatency {
  input_ms: number
  block_ms: number
  buffer_ms: number
  tune_ms: number
  output_ms: number
  total_ms: number
}

export interface VoiceStatus {
  state: 'off' | 'starting' | 'running' | 'error'
  error: string | null
  mode: string | null
  input: string | null
  output: string | null
  sample_rate: number | null
  exclusive_input: boolean
  exclusive_output: boolean
  /** Quantas entradas o mic aberto tem (2 numa interface de 2 canais). */
  input_channels: number | null
  /** Nível de cada entrada em dBFS, antes do ganho (medidores de Mic 1 / Mic 2). */
  input_levels_db: number[]
  note: number | null
  level_db: number | null
  latency: VoiceLatency | null
  underruns: number
  load: number
  reference: number | null
}

export type BackgroundStatus = 'disabled' | 'idle' | 'listing' | 'downloading' | 'done' | 'error'

export interface BackgroundVideo {
  video_id: string
  url: string
}

/** Vídeos de fundo do player (sem som), já baixados; os outros seguem baixando. */
export interface BackgroundList {
  videos: BackgroundVideo[]
  /** Quantos a playlist tem, já sem os excluídos (0 enquanto não listou). */
  total: number
  status: BackgroundStatus
  error: string | null
}
