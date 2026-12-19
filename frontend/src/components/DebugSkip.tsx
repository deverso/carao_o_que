// DEBUG: botão de teste da pontuação. Para remover, apague este arquivo e as linhas
// marcadas com "DEBUG" em Preview.tsx.

/** Nota aleatória de teste, de 40 a 100. */
const randomScore = () => 40 + Math.floor(Math.random() * 61)

/** Pula para 5 s antes do fim; no fim, a música separada recebe uma nota aleatória. */
export function DebugSkip({
  container,
  onArm,
}: {
  container: () => HTMLElement | null
  onArm: (score: number) => void
}) {
  function skip() {
    const media = container()?.querySelector<HTMLMediaElement>('audio, video')
    if (!media || !Number.isFinite(media.duration)) return
    onArm(randomScore())
    media.currentTime = Math.max(0, media.duration - 5)
    void media.play().catch(() => {})
  }
  return (
    <button
      type="button"
      onClick={skip}
      title="Teste: pula para 5 s antes do fim e simula uma nota aleatória"
      className="shrink-0 rounded border border-dashed border-amber-400 px-2 py-1 font-mono text-xs text-amber-300 hover:bg-neutral-800"
    >
      DEBUG: fim + nota
    </button>
  )
}
