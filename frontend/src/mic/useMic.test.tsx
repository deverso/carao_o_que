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
    setTrim: vi.fn(),
    setAutoTarget: vi.fn(),
    setPreset: vi.fn(),
    setCompressor: vi.fn(),
    setTune: vi.fn(() => Promise.resolve()),
    setTuneReference: vi.fn(),
    tuneFailed: false,
  }
}

const LEVEL = { targetDb: -19, trimDb: 0 }

describe('useMic', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())

  it('só abre o microfone quando ligado, e guarda a escolha', async () => {
    const engine = fakeEngine()
    const { result } = renderHook(() => useMic(LEVEL, () => engine as unknown as MicEngine))
    expect(engine.start).not.toHaveBeenCalled()

    act(() => result.current.update({ enabled: true, deviceId: 'usb' }))
    await waitFor(() => expect(result.current.live).toBe(true))
    expect(engine.start).toHaveBeenCalledWith('usb')
    expect(engine.setPreset).toHaveBeenCalledWith('light')
    expect(engine.setCompressor).toHaveBeenCalledWith(true)
    // Afinação suave ligada por padrão, a 40%.
    expect(engine.setTune).toHaveBeenCalledWith(true, 0.4)
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!)).toMatchObject({
      enabled: true,
      deviceId: 'usb',
    })

    expect(engine.setAutoTarget).toHaveBeenLastCalledWith(-19)
    expect(engine.setTrim).toHaveBeenLastCalledWith(0)

    act(() => result.current.update({ preset: 'stage', autoLevel: false }))
    expect(engine.setPreset).toHaveBeenLastCalledWith('stage')
    // Sem volume automático, o microfone fica só com o ajuste manual.
    expect(engine.setAutoTarget).toHaveBeenLastCalledWith(null)

    act(() => result.current.update({ tune: false }))
    expect(engine.setTune).toHaveBeenLastCalledWith(false, 0.4)
    act(() => result.current.setTuneReference(64))
    expect(engine.setTuneReference).toHaveBeenLastCalledWith(64)

    act(() => result.current.update({ enabled: false }))
    expect(engine.stop).toHaveBeenCalled()
    expect(result.current.live).toBe(false)
  })

  it('explica quando o navegador nega o microfone', async () => {
    const engine = fakeEngine()
    engine.start.mockRejectedValue(new DOMException('no', 'NotAllowedError'))
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ enabled: true }))
    const { result } = renderHook(() => useMic(LEVEL, () => engine as unknown as MicEngine))
    await waitFor(() => expect(result.current.error).toMatch(/não deixou usar o microfone/))
  })

  it('fecha o áudio ao sair do player', () => {
    const engine = fakeEngine()
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ enabled: true }))
    const { unmount } = renderHook(() => useMic(LEVEL, () => engine as unknown as MicEngine))
    unmount()
    expect(engine.close).toHaveBeenCalled()
  })
})

describe('useMic — ajuste por música', () => {
  beforeEach(() => localStorage.clear())

  it('aplica o alvo e o ajuste fino da música atual', async () => {
    const engine = fakeEngine()
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ enabled: true }))
    const { rerender } = renderHook(
      (level: { targetDb: number | null; trimDb: number }) =>
        useMic(level, () => engine as unknown as MicEngine),
      { initialProps: LEVEL },
    )
    await waitFor(() => expect(engine.start).toHaveBeenCalled())
    rerender({ targetDb: -22, trimDb: 3 })
    expect(engine.setAutoTarget).toHaveBeenLastCalledWith(-22)
    expect(engine.setTrim).toHaveBeenLastCalledWith(3)
  })
})
