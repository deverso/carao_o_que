import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { VoiceStatus } from '../api/types'
import { DEFAULT_SETTINGS } from '../mic/settings'
import type { MicControl } from '../mic/useMic'
import { meterFraction } from '../mic/meter'
import { NativeInputs } from './NativeInputs'

function running(channels: number): VoiceStatus {
  return {
    state: 'running',
    error: null,
    mode: 'WASAPI',
    input: 'Microfone (HD-II)',
    output: 'Fones de ouvido (HD-II)',
    sample_rate: 48000,
    exclusive_input: true,
    exclusive_output: false,
    input_channels: channels,
    input_levels_db: [-20, -100],
    note: null,
    level_db: null,
    latency: null,
    underruns: 0,
    load: 0,
    reference: null,
  }
}

function control(status: VoiceStatus, update = vi.fn()): MicControl {
  return {
    settings: { ...DEFAULT_SETTINGS, enabled: true, native: true },
    update,
    devices: [],
    live: false,
    waitingGesture: false,
    error: null,
    readNote: () => null,
    latency: () => null,
    measureRoundTrip: () => Promise.resolve(null),
    setTuneReference: vi.fn(),
    tuneFailed: false,
    native: { devices: null, status, latest: () => status, refreshDevices: vi.fn() },
  }
}

describe('NativeInputs', () => {
  it('não aparece com mic de um canal', () => {
    const { container } = render(<NativeInputs mic={control(running(1))} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('desliga o Mic 2 sem mexer no Mic 1', () => {
    const update = vi.fn()
    render(<NativeInputs mic={control(running(2), update)} />)
    fireEvent.click(screen.getByRole('checkbox', { name: /Mic 2/ }))
    expect(update).toHaveBeenCalledWith({
      nativeInputs: [
        { on: true, gainDb: 0 },
        { on: false, gainDb: 0 },
      ],
    })
  })

  it('muda o volume de uma entrada', () => {
    const update = vi.fn()
    render(<NativeInputs mic={control(running(2), update)} />)
    fireEvent.change(screen.getByRole('slider', { name: 'Volume do Mic 1' }), {
      target: { value: '6' },
    })
    expect(update).toHaveBeenCalledWith({
      nativeInputs: [
        { on: true, gainDb: 6 },
        { on: true, gainDb: 0 },
      ],
    })
  })

  it('converte dBFS na largura do medidor', () => {
    expect(meterFraction(-100)).toBe(0)
    expect(meterFraction(-30)).toBeCloseTo(0.5)
    expect(meterFraction(0)).toBe(1)
    expect(meterFraction(undefined)).toBe(0)
  })
})
