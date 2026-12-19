import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import type { HealthResponse, NetworkInfo } from './api/types'

const health: HealthResponse = {
  status: 'degraded',
  version: '0.1.0',
  yt_dlp: { available: true, version: '2026.12.12', path: null, detail: null },
  ffmpeg: { available: true, version: '7.1', path: 'C:/ffmpeg/bin/ffmpeg.exe', detail: null },
  separation: {
    demucs_available: false,
    torch_available: false,
    device: null,
    gpu_name: null,
    detail: 'PyTorch não instalado',
  },
  cache_dir: 'data/cache',
}

const network: NetworkInfo = { lan_ip: '192.168.0.10' }

// Cada rota devolve uma Response nova: o corpo de uma Response só pode ser lido uma vez.
function stubBackend(handlers: {
  health: () => Promise<Response>
  network?: () => Promise<Response>
}) {
  const networkHandler =
    handlers.network ?? (() => Promise.resolve(new Response(JSON.stringify(network))))
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => (url === '/health' ? handlers.health() : networkHandler())),
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('App', () => {
  it('mostra o status das dependências quando o backend responde', async () => {
    stubBackend({ health: () => Promise.resolve(new Response(JSON.stringify(health))) })
    vi.spyOn(console, 'info').mockImplementation(() => {})
    render(<App />)
    expect(await screen.findByText(/funcionando com pendências/)).toBeInTheDocument()
    expect(screen.getByText(/2026\.12\.12/)).toBeInTheDocument()
    expect(screen.getByText(/PyTorch não instalado/)).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledWith('/health', expect.anything())
  })

  it('mostra erro quando o backend está fora do ar', async () => {
    stubBackend({ health: () => Promise.reject(new TypeError('Failed to fetch')) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })
})
