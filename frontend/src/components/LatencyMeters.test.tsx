import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LatencyReport } from '../mic/engine'
import { estimateMs } from '../mic/latency/report'
import { medianMs } from '../mic/latency/roundTrip'
import { DEFAULT_SETTINGS } from '../mic/settings'
import type { MicControl } from '../mic/useMic'
import { LatencyMeters } from './LatencyMeters'

const REPORT: LatencyReport = {
  sampleRate: 48000,
  inputSampleRate: 44100,
  baseMs: 10,
  outputMs: 40,
  inputMs: 20,
  stages: [
    { name: 'Volume da voz automático', ms: 6 },
    { name: 'Afinação suave', ms: 10.7 },
  ],
}

function mic(roundTrip: number | null): MicControl {
  return {
    live: true,
    settings: DEFAULT_SETTINGS,
    latency: () => REPORT,
    measureRoundTrip: vi.fn(() => Promise.resolve(roundTrip)),
  } as unknown as MicControl
}

describe('medidores de atraso', () => {
  it('mostra o que o navegador informa e as etapas do app', () => {
    render(<LatencyMeters mic={mic(80)} />)
    expect(screen.getByText('40,0 ms')).toBeInTheDocument()
    expect(screen.getByText('10,7 ms')).toBeInTheDocument()
    expect(screen.getByText(/converte/)).toBeInTheDocument() // 44,1 kHz x 48 kHz
    expect(estimateMs(REPORT)).toBeCloseTo(86.7)
  })

  it('teste de ida e volta soma as etapas do app', async () => {
    render(<LatencyMeters mic={mic(80)} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Medir' })))
    expect(screen.getByRole('status')).toHaveTextContent(
      'Ida e volta: 80,0 ms · voz no fone ≈ 96,7 ms',
    )
    expect(screen.getByText(/dá para sentir o atraso/)).toBeInTheDocument()
  })

  it('avisa quando não ouviu os cliques', async () => {
    render(<LatencyMeters mic={mic(null)} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Medir' })))
    expect(screen.getByRole('status')).toHaveTextContent(/Não ouvi os cliques/)
  })

  it('mediana precisa de pelo menos 3 medições', () => {
    expect(medianMs([50, 52, 300])).toBe(52)
    expect(medianMs([50, 52])).toBeNull()
  })

  it('no modo nativo mostra as etapas do caminho fora do navegador', () => {
    const status = {
      state: 'running',
      sample_rate: 48000,
      underruns: 2,
      load: 0.12,
      latency: {
        input_ms: 3,
        block_ms: 5.3,
        buffer_ms: 10.7,
        tune_ms: 10.7,
        output_ms: 4,
        total_ms: 33.7,
      },
    }
    const control = {
      live: true,
      settings: { ...DEFAULT_SETTINGS, enabled: true, native: true },
      native: { latest: () => status },
    } as unknown as MicControl
    render(<LatencyMeters mic={control} />)
    expect(screen.getByText('Folga entre mic e fone')).toBeInTheDocument()
    expect(screen.getByText('33,7 ms')).toBeInTheDocument()
    expect(screen.getByText('12%')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Medir' })).toBeNull()
  })
})
