import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MicEngine } from './engine'
import { SETTINGS_KEY } from './settings'
import { useMic } from './useMic'

function fakeEngine() {
  return {
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    close: vi.fn(),
    resume: vi.fn(() => Promise.resolve()),
    suspended: false,
    setVolume: vi.fn(),
    setPreset: vi.fn(),
    setCompressor: vi.fn(),
  }
}

describe('useMic', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('só abre o microfone quando ligado, e guarda a escolha', async () => {
    const engine = fakeEngine()
    const { result } = renderHook(() => useMic(() => engine as unknown as MicEngine))
    expect(engine.start).not.toHaveBeenCalled()

    act(() => result.current.update({ enabled: true, deviceId: 'usb' }))
    await waitFor(() => expect(result.current.live).toBe(true))
    expect(engine.start).toHaveBeenCalledWith('usb')
    expect(engine.setPreset).toHaveBeenCalledWith('light')
    expect(engine.setCompressor).toHaveBeenCalledWith(true)
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
      enabled: true,
      deviceId: 'usb',
    })

    act(() => result.current.update({ preset: 'stage', micVolume: 0.5 }))
    expect(engine.setPreset).toHaveBeenLastCalledWith('stage')
    expect(engine.setVolume).toHaveBeenLastCalledWith(0.5)

    act(() => result.current.update({ enabled: false }))
    expect(engine.stop).toHaveBeenCalled()
    expect(result.current.live).toBe(false)
  })

  it('explica quando o navegador nega o microfone', async () => {
    const engine = fakeEngine()
    engine.start.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ enabled: true }))
    const { result } = renderHook(() => useMic(() => engine as unknown as MicEngine))
    await waitFor(() => expect(result.current.error).toMatch(/não deixou usar o microfone/))
  })

  it('fecha o áudio ao sair do player', () => {
    const engine = fakeEngine()
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ enabled: true }))
    const { unmount } = renderHook(() => useMic(() => engine as unknown as MicEngine))
    unmount()
    expect(engine.close).toHaveBeenCalled()
  })
})
