import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEEP_AWAKE_VIDEO, useKeepAwake } from './useKeepAwake'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('useKeepAwake', () => {
  it('usa a Wake Lock API em contexto seguro e solta ao sair', async () => {
    const release = vi.fn(() => Promise.resolve())
    const request = vi.fn(() => Promise.resolve({ release }))
    vi.stubGlobal('isSecureContext', true)
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })

    const { unmount } = renderHook(() => useKeepAwake(true))
    await Promise.resolve()
    expect(request).toHaveBeenCalledWith('screen')
    await Promise.resolve()
    unmount()
    expect(release).toHaveBeenCalled()
    Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true })
  })

  it('sem Wake Lock (celular em http), toca um vídeo mudo em loop a partir do toque', () => {
    vi.stubGlobal('isSecureContext', false)
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockImplementation(() => Promise.resolve())
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})

    const { unmount } = renderHook(() => useKeepAwake(true))
    const video = document.querySelector<HTMLVideoElement>('video[data-keep-awake]')!
    expect(video.getAttribute('src')).toBe(KEEP_AWAKE_VIDEO)
    expect(video.muted && video.loop).toBe(true)
    expect(play).toHaveBeenCalled()

    document.dispatchEvent(new Event('pointerdown'))
    expect(play.mock.calls.length).toBeGreaterThan(1)

    unmount()
    expect(document.querySelector('video[data-keep-awake]')).toBeNull()
  })

  it('desligado, não faz nada', () => {
    renderHook(() => useKeepAwake(false))
    expect(document.querySelector('video')).toBeNull()
  })
})
