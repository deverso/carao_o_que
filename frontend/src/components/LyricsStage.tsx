import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { LyricLine } from '../api/types'
import { COUNTDOWN_LINE, stageAt, type StageSlot, type StageState } from '../lyrics/stage'
import { lyricTime } from '../lyrics/sync'
import { KaraokeLine } from './LyricsLines'

/** Tamanho fixo das linhas: 80% da linha atual do layout anterior (7vh em tela cheia, text-3xl). */
const SIZE = { normal: 'text-2xl', fullscreen: 'text-[5.6vh]' }

/** Mesma tela (linhas, palavra e barra arredondada a 0,5%) não re-renderiza. */
function stageKey(s: StageState): string {
  const bar = s.countdown === null ? '' : Math.round(s.countdown * 200)
  return `${s.slots.map((x) => `${x.line}${x.state[0]}`).join()}|${s.word}|${bar}`
}

/** Relógio do <audio>: recalcula a cada frame enquanto toca, e em seek/play quando pausado. */
function useStage(
  audioRef: RefObject<HTMLAudioElement | null>,
  lines: LyricLine[],
  offsetMs: number,
): StageState {
  const [stage, setStage] = useState(() => stageAt(lines, lyricTime(0, offsetMs)))
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    let frame = 0
    let key = ''
    const tick = () => {
      const next = stageAt(lines, lyricTime(audio.currentTime, offsetMs))
      const nextKey = stageKey(next)
      if (nextKey !== key) {
        key = nextKey
        setStage(next)
      }
      if (!audio.paused) frame = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    }
    const events = ['play', 'seeked', 'loadedmetadata'] as const
    events.forEach((name) => audio.addEventListener(name, start))
    start()
    return () => {
      cancelAnimationFrame(frame)
      events.forEach((name) => audio.removeEventListener(name, start))
    }
  }, [audioRef, lines, offsetMs])
  return stage
}

/** Linha que não cabe na largura encolhe (em vez de quebrar), para as posições não mudarem. */
function FitText({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  const [scale, setScale] = useState(1)
  useLayoutEffect(() => {
    const box = outer.current
    const text = inner.current
    if (!box || !text) return
    const fit = () => {
      const width = text.scrollWidth
      setScale(width > box.clientWidth && width > 0 ? box.clientWidth / width : 1)
    }
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(box)
    observer?.observe(text) // a fonte pode carregar depois e mudar a largura
    return () => observer?.disconnect()
  }, [children])
  return (
    <div ref={outer} className="mx-auto w-[92%] overflow-hidden">
      <span
        ref={inner}
        className="inline-block whitespace-nowrap"
        // Maior que a caixa, o texto começa na borda esquerda: encolhe a partir dela.
        style={
          scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'left center' } : undefined
        }
      >
        {children}
      </span>
    </div>
  )
}

/** Tempo do fade ao aparecer e sumir. */
const FADE = 'transition-opacity duration-700 ease-in-out'

interface SlotProps {
  slot: StageSlot
  lines: LyricLine[]
  word: number
  countdown: number | null
  onLineClick?: (line: LyricLine) => void
}

/** Uma posição fixa. Ao esvaziar, continua mostrando o último conteúdo enquanto some (fade). */
function SlotRow({ slot, lines, word, countdown, onLineClick }: SlotProps) {
  const [last, setLast] = useState<StageSlot | null>(slot.line === null ? null : slot)
  if (slot.line !== null && (last?.line !== slot.line || last.state !== slot.state)) setLast(slot)
  const visible = slot.line !== null
  const shown = visible ? slot : last
  const line = shown && shown.line !== null && shown.line >= 0 ? lines[shown.line]! : null
  const isBar = shown?.line === COUNTDOWN_LINE
  const state = shown?.state ?? 'next'
  return (
    <li
      aria-hidden={!visible || undefined}
      aria-current={visible && state === 'active' && line ? 'true' : undefined}
      onClick={visible && line && onLineClick ? () => onLineClick(line) : undefined}
      className={[
        'relative w-full',
        FADE,
        visible ? 'opacity-100' : 'pointer-events-none opacity-0',
        visible && line && onLineClick ? 'cursor-pointer' : '',
        state === 'active' && 'font-bold text-white',
        state === 'sung' && 'text-neutral-500',
        state === 'next' && 'text-neutral-200',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {isBar ? (
        // A barra ocupa a altura de uma linha, como se fosse parte da letra.
        <div className="flex h-[1.25em] items-center justify-center">
          <div
            role="progressbar"
            aria-label="Contagem para começar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((countdown ?? 1) * 100)}
            className="h-[0.18em] w-3/5 overflow-hidden rounded-full bg-neutral-700"
          >
            <div className="h-full bg-pink-400" style={{ width: `${(countdown ?? 1) * 100}%` }} />
          </div>
        </div>
      ) : (
        <FitText>
          {!line ? (
            '\u00a0'
          ) : visible && state === 'active' && line.words?.length ? (
            <KaraokeLine words={line.words.map((w) => w.text)} activeWord={word} />
          ) : (
            line.text || '♪'
          )}
        </FitText>
      )}
    </li>
  )
}

interface Props {
  audioRef: RefObject<HTMLAudioElement | null>
  lines: LyricLine[]
  offsetMs: number
  fullscreen?: boolean
  onLineClick?: (line: LyricLine) => void
}

/**
 * Letra do PC em 4 posições fixas, centralizadas. Cada linha aparece quando a de duas antes
 * termina e some quando a seguinte termina (ver `stageAt`). Antes da primeira linha, uma barra
 * de 5 s na posição dela conta o tempo até a voz entrar.
 */
export function LyricsStage({ audioRef, lines, offsetMs, fullscreen = false, onLineClick }: Props) {
  const stage = useStage(audioRef, lines, offsetMs)
  const size = fullscreen ? SIZE.fullscreen : SIZE.normal

  return (
    <ol
      aria-label="Letra"
      className={`flex flex-col items-center gap-[0.35em] text-center leading-tight ${size}`}
    >
      {stage.slots.map((slot, position) => (
        <SlotRow
          key={position}
          slot={slot}
          lines={lines}
          word={stage.word}
          countdown={stage.countdown}
          onLineClick={onLineClick}
        />
      ))}
    </ol>
  )
}
