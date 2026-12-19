import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TUNE_REFERENCE_MS, useTuneReference } from './useTuneReference'

afterEach(() => vi.useRealTimers())

describe('useTuneReference', () => {
  it('manda a nota da melodia no ponto da música, e null parado ou ao sair', () => {
    vi.useFakeTimers()
    const media = { paused: false, ended: false, currentTime: 1.0 } as HTMLMediaElement
    const mediaRef = { current: media }
    const setReference = vi.fn()
    const referenceAt = (t: number) => (t < 2 ? 60 : null)
    const { rerender, unmount } = renderHook(
      ({ active }) => useTuneReference({ mediaRef, active, referenceAt, setReference }),
      { initialProps: { active: true } },
    )
    act(() => vi.advanceTimersByTime(TUNE_REFERENCE_MS))
    expect(setReference).toHaveBeenLastCalledWith(60)
    const calls = setReference.mock.calls.length
    act(() => vi.advanceTimersByTime(TUNE_REFERENCE_MS * 3))
    expect(setReference.mock.calls.length).toBe(calls) // só manda quando muda

    media.currentTime = 2.5
    act(() => vi.advanceTimersByTime(TUNE_REFERENCE_MS))
    expect(setReference).toHaveBeenLastCalledWith(null)

    media.currentTime = 1
    Object.assign(media, { paused: true })
    act(() => vi.advanceTimersByTime(TUNE_REFERENCE_MS))
    expect(setReference).toHaveBeenLastCalledWith(null)

    Object.assign(media, { paused: false })
    act(() => vi.advanceTimersByTime(TUNE_REFERENCE_MS))
    expect(setReference).toHaveBeenLastCalledWith(60)
    rerender({ active: false })
    expect(setReference).toHaveBeenLastCalledWith(null)
    unmount()
  })
})
