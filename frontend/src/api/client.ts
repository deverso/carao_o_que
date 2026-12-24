import type {
  BackgroundList,
  HealthResponse,
  Lyrics,
  LyricsOptions,
  Melody,
  NetworkInfo,
  Participant,
  PlaybackReport,
  PlaybackState,
  QueueEntry,
  QueueResponse,
  RankingEntry,
  ScoreResult,
  SearchResponse,
  TrackKind,
  TrackLoudness,
  TrackStatus,
  VoiceDevices,
  VoiceParams,
  VoiceStart,
  VoiceStatus,
} from './types'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (!response.ok) {
    let detail = response.statusText
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string') detail = body.detail
    } catch {
      // corpo não-JSON: mantém statusText
    }
    throw new ApiError(response.status, detail)
  }
  return (await response.json()) as T
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>('/health', { signal })
}

/** Enfileira a URL no backend. Cache hit volta direto com status "ready". */
export function processTrack(url: string): Promise<TrackStatus> {
  return request<TrackStatus>('/api/tracks/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}

/** IP do PC na LAN, para o QR Code da tela do celular. */
/** Vídeos de fundo já baixados (o backend baixa o resto em segundo plano). */
export function getBackgrounds(signal?: AbortSignal): Promise<BackgroundList> {
  return request<BackgroundList>('/api/backgrounds', { signal })
}

export function getNetworkInfo(signal?: AbortSignal): Promise<NetworkInfo> {
  return request<NetworkInfo>('/api/network', { signal })
}

/** Busca pelo nome: faixas em cache primeiro, depois YouTube. Vazio lista o cache. */
export function searchTracks(query: string, signal?: AbortSignal): Promise<SearchResponse> {
  return request<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`, { signal })
}

export function getTrackStatus(videoId: string, signal?: AbortSignal): Promise<TrackStatus> {
  return request<TrackStatus>(`/api/tracks/${encodeURIComponent(videoId)}/status`, { signal })
}

export function getLyrics(videoId: string, refresh = false, signal?: AbortSignal): Promise<Lyrics> {
  const query = refresh ? '?refresh=true' : ''
  return request<Lyrics>(`/api/tracks/${encodeURIComponent(videoId)}/lyrics${query}`, { signal })
}

export type LyricsFormat = 'auto' | 'lrc' | 'text'

export function saveLyrics(
  videoId: string,
  content: string,
  format: LyricsFormat = 'auto',
): Promise<Lyrics> {
  return request<Lyrics>(`/api/tracks/${encodeURIComponent(videoId)}/lyrics`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, format }),
  })
}

/** Letras do LRCLIB para a música; `query` troca a pesquisa (outro título ou artista). */
export function getLyricsOptions(
  videoId: string,
  signal?: AbortSignal,
  query?: string,
): Promise<LyricsOptions> {
  const q = query?.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''
  return request<LyricsOptions>(`/api/tracks/${encodeURIComponent(videoId)}/lyrics/options${q}`, {
    signal,
  })
}

export function chooseLyrics(videoId: string, lrclibId: number): Promise<Lyrics> {
  return request<Lyrics>(`/api/tracks/${encodeURIComponent(videoId)}/lyrics/lrclib/${lrclibId}`, {
    method: 'PUT',
  })
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }
const queuePath = (videoId: string) => `/api/queue/${encodeURIComponent(videoId)}`

/** Fila compartilhada entre o PC e os celulares. */
export function getQueue(signal?: AbortSignal): Promise<QueueResponse> {
  return request<QueueResponse>('/api/queue', { signal })
}

/** Põe no fim da fila (e começa o preparo). Repetida não duplica. */
export function addToQueue(url: string, participantId?: string | null): Promise<QueueEntry> {
  const body = participantId ? { url, participant_id: participantId } : { url }
  return request<QueueEntry>('/api/queue', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  })
}

export function removeFromQueue(videoId: string): Promise<QueueResponse> {
  return request<QueueResponse>(queuePath(videoId), { method: 'DELETE' })
}

export function moveInQueue(videoId: string, delta: -1 | 1): Promise<QueueResponse> {
  return request<QueueResponse>(`${queuePath(videoId)}/move`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ delta }),
  })
}

export function retryInQueue(videoId: string): Promise<QueueResponse> {
  return request<QueueResponse>(`${queuePath(videoId)}/retry`, { method: 'POST' })
}

/** Corrige a detecção de karaokê: "video" toca o vídeo como está, "separate" separa a voz. */
export function setKindInQueue(videoId: string, kind: TrackKind): Promise<QueueResponse> {
  return request<QueueResponse>(`${queuePath(videoId)}/kind`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind }),
  })
}

/** O que está tocando no PC agora (o celular usa para mostrar a letra junto). */
export function getPlayback(signal?: AbortSignal): Promise<PlaybackState> {
  return request<PlaybackState>('/api/playback', { signal })
}

/** O player do PC avisa o backend do que está tocando. */
export function reportPlayback(report: PlaybackReport): Promise<PlaybackState> {
  return request<PlaybackState>('/api/playback', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
    keepalive: true, // chega mesmo se a aba estiver fechando
  })
}

const participantPath = (id: string) => `/api/participants/${encodeURIComponent(id)}`

/** Cria o perfil (nome + foto em data URL, já reduzida). */
export function createParticipant(name: string, photo: string | null): Promise<Participant> {
  return request<Participant>('/api/participants', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ name, photo }),
  })
}

export function getParticipant(id: string, signal?: AbortSignal): Promise<Participant> {
  return request<Participant>(participantPath(id), { signal })
}

/** Troca nome e/ou foto; o que vier null fica como está. */
export function updateParticipant(
  id: string,
  changes: { name?: string; photo?: string | null },
): Promise<Participant> {
  return request<Participant>(participantPath(id), {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify(changes),
  })
}

/** Ganho para nivelar a música e alvo da voz do microfone (mede na primeira vez). */
export function getLoudness(videoId: string, signal?: AbortSignal): Promise<TrackLoudness> {
  return request<TrackLoudness>(`/api/tracks/${videoId}/loudness`, { signal })
}

/** Melodia da voz original para a pontuação (extrai na primeira vez; 404 em vídeo de karaokê). */
export function getMelody(videoId: string, signal?: AbortSignal): Promise<Melody> {
  return request<Melody>(`/api/tracks/${videoId}/melody`, { signal })
}

/** Registra a nota de quem cantou e devolve o ranking da sessão. */
export function postScore(
  videoId: string,
  score: number,
  participantId?: string | null,
): Promise<ScoreResult> {
  return request<ScoreResult>('/api/scores', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ video_id: videoId, score, participant_id: participantId ?? null }),
  })
}

export function getRanking(signal?: AbortSignal): Promise<RankingEntry[]> {
  return request<RankingEntry[]>('/api/scores', { signal })
}

// Retorno de voz nativo (processo de áudio iniciado pelo backend).
export function listVoiceDevices(): Promise<VoiceDevices> {
  return request<VoiceDevices>('/api/voice/devices')
}

export function startVoice(config: VoiceStart): Promise<VoiceStatus> {
  return request<VoiceStatus>('/api/voice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
}

export function updateVoiceParams(params: VoiceParams): Promise<VoiceStatus> {
  return request<VoiceStatus>('/api/voice/params', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  })
}

export function getVoiceStatus(): Promise<VoiceStatus> {
  return request<VoiceStatus>('/api/voice')
}

export function stopVoice(): Promise<VoiceStatus> {
  return request<VoiceStatus>('/api/voice', { method: 'DELETE', keepalive: true })
}
