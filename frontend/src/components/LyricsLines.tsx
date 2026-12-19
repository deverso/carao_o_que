import { useEffect, useRef } from 'react'
import type { LyricLine } from '../api/types'

/** Linha ativa com as palavras já cantadas pintadas, estilo karaokê. */
export function KaraokeLine({ words, activeWord }: { words: string[]; activeWord: number }) {
  return (
    <>
      {words.map((word, i) => (
        <span key={i}>
          <span
            data-sung={i <= activeWord ? 'true' : undefined}
            className={`transition-colors duration-150 ${
              i < activeWord ? 'text-pink-400' : i === activeWord ? 'text-pink-300' : 'text-white'
            }`}
          >
            {word}
          </span>
          {i < words.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  )
}

interface Props {
  lines: LyricLine[]
  synced: boolean
  active: number
  activeWord: number
  /** Clique numa linha (o PC usa para pular até ela). */
  onLineClick?: (line: LyricLine) => void
  className?: string
}

/** Lista da letra com a linha ativa no centro, usada no PC e no celular. */
export function LyricsLines({ lines, synced, active, activeWord, onLineClick, className }: Props) {
  const containerRef = useRef<HTMLOListElement>(null)

  // Rolagem suave mantendo a linha ativa no centro.
  useEffect(() => {
    if (active < 0) return
    const el = containerRef.current?.children[active] as HTMLElement | undefined
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }, [active])

  return (
    <ol
      ref={containerRef}
      aria-label="Letra"
      className={`flex flex-col gap-2 overflow-y-auto text-center leading-snug ${className ?? ''}`}
    >
      {lines.map((line, index) => {
        const state = !synced
          ? 'plain'
          : index === active
            ? 'active'
            : index < active
              ? 'past'
              : 'next'
        return (
          <li
            key={index}
            aria-current={state === 'active' ? 'true' : undefined}
            onClick={onLineClick ? () => onLineClick(line) : undefined}
            className={[
              'transition-all duration-300',
              synced && onLineClick ? 'cursor-pointer' : '',
              state === 'active' && 'scale-105 font-bold text-white',
              state === 'past' && 'text-neutral-500',
              state === 'next' && 'text-neutral-300',
              state === 'plain' && 'text-lg text-neutral-100',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {state === 'active' && line.words?.length ? (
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
