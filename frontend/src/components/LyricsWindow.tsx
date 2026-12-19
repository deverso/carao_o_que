import type { LyricLine } from '../api/types'
import { KaraokeLine } from './LyricsLines'

interface Props {
  lines: LyricLine[]
  active: number
  activeWord: number
  fullscreen?: boolean
  onLineClick?: (line: LyricLine) => void
}

/** Tamanhos da letra no PC. Em tela cheia, relativos à altura da tela (1080p ≈ 76 px e 49 px). */
const SIZE = {
  normal: { current: 'text-3xl', other: 'text-xl', height: 'min-h-40' },
  fullscreen: { current: 'text-[7vh]', other: 'text-[4.5vh]', height: 'min-h-[26vh]' },
}

/**
 * Só três linhas: a anterior, a atual e a próxima. Antes da primeira linha cantada, a do meio
 * mostra a primeira (ainda apagada) para a pessoa já ler o que vem.
 */
export function LyricsWindow({
  lines,
  active,
  activeWord,
  fullscreen = false,
  onLineClick,
}: Props) {
  const center = Math.max(active, 0)
  const size = fullscreen ? SIZE.fullscreen : SIZE.normal
  const slots = [
    { index: center - 1, role: 'past' },
    { index: center, role: active >= 0 ? 'active' : 'next' },
    { index: center + 1, role: 'next' },
  ] as const

  return (
    <ol
      aria-label="Letra"
      className={`flex ${size.height} flex-col justify-end gap-[0.4em] text-center leading-tight`}
    >
      {slots.map(({ index, role }) => {
        const line = lines[index]
        // Linha vazia mantém o espaço, para a letra não pular de lugar.
        if (!line)
          return (
            <li key={`vazio-${index}`} aria-hidden="true" className={size.other}>
              &nbsp;
            </li>
          )
        return (
          <li
            key={index}
            aria-current={role === 'active' ? 'true' : undefined}
            onClick={onLineClick ? () => onLineClick(line) : undefined}
            className={[
              'text-balance transition-colors duration-300',
              onLineClick ? 'cursor-pointer' : '',
              role === 'active' ? `${size.current} font-bold text-white` : size.other,
              role === 'past' && 'text-neutral-500',
              role === 'next' && 'text-neutral-300',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {role === 'active' && line.words?.length ? (
              <KaraokeLine words={line.words.map((w) => w.text)} activeWord={activeWord} />
            ) : (
              line.text || '♪'
            )}
          </li>
        )
      })}
    </ol>
  )
}
