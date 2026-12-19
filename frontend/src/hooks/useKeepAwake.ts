import { useEffect } from 'react'

/** Vídeo mudo de 2 s em loop: segura a tela onde a Wake Lock API não existe. */
export const KEEP_AWAKE_VIDEO = '/keep-awake.mp4'

const GESTURES = ['pointerdown', 'touchend', 'click', 'keydown'] as const

/**
 * Mantém a tela ligada enquanto `active` (sem descanso de tela no PC, sem apagar no celular).
 *
 * Usa a Screen Wake Lock API quando dá. Ela só existe em contexto seguro: no PC (localhost)
 * funciona; no celular, aberto por http://192.168.x.x, não. Aí cai no truque do NoSleep.js:
 * um vídeo mudo tocando em loop. O navegador só deixa o vídeo tocar depois de um toque na
 * página, então ele começa no primeiro toque. Tudo é solto ao sair da tela.
 */
export function useKeepAwake(active: boolean) {
  useEffect(() => {
    if (!active) return
    let stopped = false
    const cleanups: Array<() => void> = []

    const wakeLock = typeof navigator !== 'undefined' ? navigator.wakeLock : undefined
    if (wakeLock && window.isSecureContext) {
      let sentinel: WakeLockSentinel | null = null
      const request = () => {
        if (stopped || document.visibilityState !== 'visible') return
        wakeLock
          .request('screen')
          .then((s) => {
            if (stopped) void s.release()
            else sentinel = s
          })
          .catch(() => {}) // bateria fraca, aba em segundo plano...: tenta na próxima volta
      }
      // O navegador solta a trava quando a aba some; pede de novo ao voltar.
      document.addEventListener('visibilitychange', request)
      request()
      cleanups.push(() => {
        document.removeEventListener('visibilitychange', request)
        void sentinel?.release().catch(() => {})
      })
    } else {
      const video = document.createElement('video')
      video.src = KEEP_AWAKE_VIDEO
      video.muted = true
      video.loop = true
      video.playsInline = true
      video.setAttribute('playsinline', '')
      video.setAttribute('aria-hidden', 'true')
      video.setAttribute('data-keep-awake', '')
      // Na página (alguns navegadores ignoram vídeo fora do documento), mas invisível.
      video.style.cssText =
        'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none'
      document.body.appendChild(video)

      const play = () => {
        if (stopped) return
        const playing = video.play()
        if (playing && typeof playing.then === 'function') {
          playing.then(removeGestures, () => {}) // sem toque ainda: espera o primeiro
        }
      }
      const removeGestures = () => GESTURES.forEach((g) => document.removeEventListener(g, play))
      GESTURES.forEach((g) => document.addEventListener(g, play, { passive: true }))
      play()
      cleanups.push(() => {
        removeGestures()
        video.pause()
        video.removeAttribute('src')
        video.load()
        video.remove()
      })
    }

    return () => {
      stopped = true
      cleanups.forEach((fn) => fn())
    }
  }, [active])
}
