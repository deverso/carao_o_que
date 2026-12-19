import type { HealthResponse, NetworkInfo, SearchResponse, TrackStatus } from './types'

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

export function getNetworkInfo(signal?: AbortSignal): Promise<NetworkInfo> {
  return request<NetworkInfo>('/api/network', { signal })
}

export function searchTracks(query: string, signal?: AbortSignal): Promise<SearchResponse> {
  return request<SearchResponse>(`/api/search?q=${encodeURIComponent(query)}`, { signal })
}

export function processTrack(url: string): Promise<TrackStatus> {
  return request<TrackStatus>('/api/tracks/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  })
}

export function getTrackStatus(videoId: string, signal?: AbortSignal): Promise<TrackStatus> {
  return request<TrackStatus>(`/api/tracks/${videoId}/status`, { signal })
}
