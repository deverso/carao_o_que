import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TrackLoudness } from '../api/types'
import type { Levels } from '../audio/useLevels'
import { DEFAULT_SETTINGS } from '../mic/settings'
import type { MicControl } from '../mic/useMic'
import { formatDb } from '../audio/trims'
import { MicControls } from './MicControls'

const LOUDNESS: TrackLoudness = {
  target_lufs: -16,
  measured_lufs: -10,
  gain_db: -6,
  voice_ratio_db: -3,
  voice_target_lufs: -19,
  source: 'instrumental',
  ratio_source: 'original',
}

function levels(patch: Partial<Levels> = {}): Levels {
  return { loudness: LOUDNESS, trims: { instrumentalDb: 0, micDb: 0 }, setTrims: vi.fn(), ...patch }
}

function control(patch: Partial<MicControl> = {}): MicControl {
  return {
    settings: DEFAULT_SETTINGS,
    update: vi.fn(),
    devices: [],
    live: false,
    waitingGesture: false,
    error: null,
    readNote: () => null,
    latency: () => null,
    measureRoundTrip: () => Promise.resolve(null),
    setTuneReference: vi.fn(),
    tuneFailed: false,
    native: { devices: null, status: null, latest: () => null, refreshDevices: vi.fn() },
    ...patch,
  }
}

describe('MicControls', () => {
  it('liga o microfone, troca o efeito e ajusta os volumes separados', () => {
    const mic = control()
    const lv = levels()
    render(<MicControls mic={mic} levels={lv} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ligar microfone' }))
    expect(mic.update).toHaveBeenCalledWith({ enabled: true })

    fireEvent.change(screen.getByLabelText('Efeito'), { target: { value: 'off' } })
    expect(mic.update).toHaveBeenCalledWith({ preset: 'off' })

    fireEvent.click(screen.getByLabelText('Volume da voz automático'))
    expect(mic.update).toHaveBeenCalledWith({ compressor: false })

    fireEvent.change(screen.getByLabelText(/Instrumental/), { target: { value: '-3' } })
    expect(lv.setTrims).toHaveBeenCalledWith({ instrumentalDb: -3 })
    fireEvent.change(screen.getByLabelText(/Microfone/), { target: { value: '4.5' } })
    expect(lv.setTrims).toHaveBeenCalledWith({ micDb: 4.5 })

    fireEvent.click(screen.getByLabelText('Volume automático'))
    expect(mic.update).toHaveBeenCalledWith({ autoLevel: false })
    expect(
      screen.getByText(/nivelada \(−6 dB\), voz na proporção da gravação original/),
    ).toBeInTheDocument()
  })

  it('vídeo de karaokê usa a proporção média', () => {
    const lv = levels({
      loudness: { ...LOUDNESS, source: 'video', gain_db: 2.5, ratio_source: 'average' },
    })
    render(<MicControls mic={control()} levels={lv} />)
    expect(screen.getByText(/Vídeo nivelado|Vídeo nivelada/)).toBeInTheDocument()
    expect(screen.getByText(/proporção média das outras músicas/)).toBeInTheDocument()
  })

  it('mostra "Padrão" só no slider fora de 0 dB e volta ao padrão', () => {
    const lv = levels({ trims: { instrumentalDb: -3, micDb: 0 } })
    render(<MicControls mic={control()} levels={lv} />)
    expect(screen.queryByRole('button', { name: 'Voltar Microfone ao padrão' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Voltar Instrumental ao padrão' }))
    expect(lv.setTrims).toHaveBeenCalledWith({ instrumentalDb: 0 })
  })

  it('formata os ajustes em dB', () => {
    expect(formatDb(0)).toBe('0 dB')
    expect(formatDb(3)).toBe('+3 dB')
    expect(formatDb(-4.5)).toBe('−4,5 dB')
  })

  it('lista os microfones para escolher o USB', () => {
    const lv = levels()
    const mic = control({
      settings: { ...DEFAULT_SETTINGS, enabled: true },
      live: true,
      devices: [
        {
          deviceId: 'default',
          kind: 'audioinput',
          label: 'Padrão',
          groupId: '',
        } as MediaDeviceInfo,
        { deviceId: 'usb1', kind: 'audioinput', label: 'Mic USB', groupId: '' } as MediaDeviceInfo,
      ],
    })
    render(<MicControls mic={mic} levels={lv} />)
    expect(screen.getByText('Microfone ao vivo')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Aparelho'), { target: { value: 'usb1' } })
    expect(mic.update).toHaveBeenCalledWith({ deviceId: 'usb1' })
  })

  it('mostra o erro do microfone', () => {
    render(
      <MicControls
        mic={control({
          settings: { ...DEFAULT_SETTINGS, enabled: true },
          error: 'Microfone não encontrado.',
        })}
        levels={levels()}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Microfone não encontrado.')
  })

  it('liga, desliga e ajusta a afinação suave', () => {
    const mic = control()
    render(<MicControls mic={mic} levels={levels()} />)
    const tune = screen.getByRole('checkbox', { name: 'Afinação suave' })
    expect(tune).toBeChecked()
    expect(screen.getByText('40%')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('slider', { name: /Intensidade/ }), {
      target: { value: '55' },
    })
    expect(mic.update).toHaveBeenLastCalledWith({ tuneStrength: 0.55 })
    fireEvent.click(tune)
    expect(mic.update).toHaveBeenLastCalledWith({ tune: false })
  })

  it('sem afinação, some o controle de intensidade', () => {
    render(
      <MicControls
        mic={control({ settings: { ...DEFAULT_SETTINGS, tune: false } })}
        levels={levels()}
      />,
    )
    expect(screen.queryByRole('slider', { name: /Intensidade/ })).toBeNull()
  })

  it('avisa quando a afinação não carrega', () => {
    render(
      <MicControls
        mic={control({ settings: { ...DEFAULT_SETTINGS, enabled: true }, tuneFailed: true })}
        levels={levels()}
      />,
    )
    expect(screen.getByText(/afinação suave não funciona/)).toBeInTheDocument()
  })

  it('modo nativo: escolhe mic e fone do backend e mostra o atraso', () => {
    const update = vi.fn()
    const mic = control({
      update,
      settings: { ...DEFAULT_SETTINGS, enabled: true, native: true },
      live: true,
      native: {
        devices: {
          available: true,
          reason: null,
          hostapi: 'Windows WASAPI',
          devices: [
            {
              name: 'Mic USB',
              inputs: 2,
              outputs: 0,
              sample_rate: 48000,
              default_input: true,
              default_output: false,
            },
            {
              name: 'Fone USB',
              inputs: 0,
              outputs: 2,
              sample_rate: 48000,
              default_input: false,
              default_output: true,
            },
          ],
        },
        status: {
          state: 'running',
          error: null,
          mode: 'WASAPI',
          input: 'Mic USB',
          output: 'Fone USB',
          sample_rate: 48000,
          exclusive_input: true,
          exclusive_output: false,
          input_channels: 1,
          input_levels_db: [],
          note: null,
          level_db: null,
          latency: {
            input_ms: 3,
            block_ms: 5.3,
            buffer_ms: 10.7,
            tune_ms: 10.7,
            output_ms: 4,
            total_ms: 33.7,
          },
          underruns: 0,
          load: 0.1,
          reference: null,
        },
        latest: () => null,
        refreshDevices: vi.fn(),
      },
    })
    render(<MicControls mic={mic} levels={levels()} />)
    expect(screen.getByLabelText('Modo nativo (baixa latência)')).toBeChecked()
    fireEvent.change(screen.getByLabelText('Mic'), { target: { value: 'Mic USB' } })
    expect(update).toHaveBeenCalledWith({ nativeInput: 'Mic USB' })
    fireEvent.change(screen.getByLabelText('Fone'), { target: { value: 'Fone USB' } })
    expect(update).toHaveBeenCalledWith({ nativeOutput: 'Fone USB' })
    expect(screen.getByText(/Voz nativa ao vivo \(WASAPI, mic exclusivo\)/)).toBeInTheDocument()
    expect(screen.getByText(/33,7 ms/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Aparelho')).toBeNull() // o mic do navegador fica de fora
  })

  it('modo nativo sem sounddevice explica o que instalar', () => {
    const mic = control({
      settings: { ...DEFAULT_SETTINGS, native: true },
      native: {
        devices: { available: false, reason: 'Falta instalar', hostapi: null, devices: [] },
        status: null,
        latest: () => null,
        refreshDevices: vi.fn(),
      },
    })
    render(<MicControls mic={mic} levels={levels()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Modo nativo indisponível: Falta instalar')
  })
})
