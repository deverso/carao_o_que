import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import type { HealthResponse } from './api/types'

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

afterEach(() => vi.unstubAllGlobals())

describe('App', () => {
  it('mostra o status das dependências quando o backend responde', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(health))))
    vi.spyOn(console, 'info').mockImplementation(() => {})
    render(<App />)
    expect(await screen.findByText(/funcionando com pendências/)).toBeInTheDocument()
    expect(screen.getByText(/2026\.12\.12/)).toBeInTheDocument()
    expect(screen.getByText(/PyTorch não instalado/)).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledWith('/health', expect.anything())
  })

  it('mostra erro quando o backend está fora do ar', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to fetch')
  })
})
