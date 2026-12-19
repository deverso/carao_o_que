import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../mic/settings'
import type { MicControl } from '../mic/useMic'
import { MicControls } from './MicControls'

function control(patch: Partial<MicControl> = {}): MicControl {
  return {
    settings: DEFAULT_SETTINGS,
    update: vi.fn(),
    devices: [],
    live: false,
    waitingGesture: false,
    error: null,
    ...patch,
  }
}

describe('MicControls', () => {
  it('liga o microfone, troca o efeito e ajusta os volumes separados', () => {
    const mic = control()
    render(<MicControls mic={mic} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ligar microfone' }))
    expect(mic.update).toHaveBeenCalledWith({ enabled: true })

    fireEvent.change(screen.getByLabelText('Efeito'), { target: { value: 'off' } })
    expect(mic.update).toHaveBeenCalledWith({ preset: 'off' })

    fireEvent.click(screen.getByLabelText('Volume da voz automático'))
    expect(mic.update).toHaveBeenCalledWith({ compressor: false })

    fireEvent.change(screen.getByLabelText(/Instrumental/), { target: { value: '0.4' } })
    expect(mic.update).toHaveBeenCalledWith({ instrumentalVolume: 0.4 })
    fireEvent.change(screen.getByLabelText(/Microfone/), { target: { value: '1.2' } })
    expect(mic.update).toHaveBeenCalledWith({ micVolume: 1.2 })
  })

  it('lista os microfones para escolher o USB', () => {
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
    render(<MicControls mic={mic} />)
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
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Microfone não encontrado.')
  })
})
