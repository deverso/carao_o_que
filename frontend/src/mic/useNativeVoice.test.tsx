import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceStatus } from '../api/types'
import { DEFAULT_SETTINGS } from './settings'
import { NATIVE_RESTART_MS, useNativeVoice } from './useNativeVoice'

const api = vi.hoisted(() => ({
  startVoice: vi.fn(),
  getVoiceStatus: vi.fn(),
  stopVoice: vi.fn(),
  updateVoiceParams: vi.fn(),
  listVoiceDevices: vi.fn(),
}))
vi.mock('../api/client', () => api)

const running = {
  state: 'running',
  input_channels: 2,
  input_levels_db: [],
} as unknown as VoiceStatus
const off = { state: 'off', input_levels_db: [] } as unknown as VoiceStatus

describe('useNativeVoice', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.startVoice.mockResolvedValue(running)
    api.getVoiceStatus.mockResolvedValue(running)
    api.stopVoice.mockResolvedValue(off)
    api.updateVoiceParams.mockResolvedValue(running)
    api.listVoiceDevices.mockResolvedValue({ available: true, devices: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('religa a voz se o backend desligou sozinho', async () => {
    const settings = { ...DEFAULT_SETTINGS, enabled: true, native: true }
    renderHook(() => useNativeVoice(settings, { autoTarget: null, trimDb: 0 }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(api.startVoice).toHaveBeenCalledTimes(1)

    api.getVoiceStatus.mockResolvedValue(off)
    // Logo depois de ligar ainda não religa (o backend pode estar subindo)...
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NATIVE_RESTART_MS / 2)
    })
    expect(api.startVoice).toHaveBeenCalledTimes(1)
    // ...passado o intervalo, religa uma vez só.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NATIVE_RESTART_MS)
    })
    expect(api.startVoice).toHaveBeenCalledTimes(2)
  })

  it('não religa depois que o microfone foi desligado aqui', async () => {
    const on = { ...DEFAULT_SETTINGS, enabled: true, native: true }
    const { rerender } = renderHook(({ s }) => useNativeVoice(s, { autoTarget: null, trimDb: 0 }), {
      initialProps: { s: on },
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    rerender({ s: { ...on, enabled: false } })
    api.getVoiceStatus.mockResolvedValue(off)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NATIVE_RESTART_MS * 3)
    })
    expect(api.startVoice).toHaveBeenCalledTimes(1)
    expect(api.stopVoice).toHaveBeenCalled()
  })
})
